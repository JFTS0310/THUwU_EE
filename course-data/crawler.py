"""東海大學課程資料爬蟲（只用 Python 標準函式庫）

    python crawler.py                 更新最新學期；學校一公布新學期就會自動加進來
    python crawler.py 114-2 115-1     指定學期
    python crawler.py --details all   評分方式全部重抓（約 40 分鐘）
    python crawler.py --details 0     只抓課程清單，不抓評分方式

產生的檔案
    index.json          有哪些學期（最新的在最前面）
    1151.json           課程清單
    1151.grading.json   評分方式，網頁打開課程說明時才載入
"""
import argparse
import datetime
import html
import json
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

BASE = "https://course.thu.edu.tw"
HERE = Path(__file__).resolve().parent
TAIPEI = datetime.timezone(datetime.timedelta(hours=8))

PAGE_SIZE = 500
DETAIL_DELAY = 0.45       # 查太快學校會回 503
MIN_COURSES = 500         # 新學期的課還沒登入完，先不上架
MAX_SHRINK = 0.7          # 比上次少三成以上，當作學校網站出問題，不覆蓋


# ---------- 連線 ----------

def get_json(path, tries=6):
    request = urllib.request.Request(BASE + path, headers={"User-Agent": "Mozilla/5.0 (course timetable updater)"})
    for attempt in range(tries):
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                return json.loads(response.read().decode("utf-8-sig"))
        except (urllib.error.URLError, TimeoutError, ConnectionError, json.JSONDecodeError) as error:
            if isinstance(error, urllib.error.HTTPError) and error.code not in (429, 500, 502, 503, 504):
                raise
            if attempt == tries - 1:
                raise
            time.sleep(3 * 2 ** attempt)


# ---------- 解析 ----------

def plain(fragment):
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", fragment or ""))).strip()


def credit_of(pair, term):
    """學分欄是「上學期-下學期」，例如 3-0、0-2、3-3。"""
    parts = (pair or "").split("-")
    index = 1 if str(term) == "2" and len(parts) > 1 else 0
    try:
        value = float(parts[index])
    except ValueError:
        return 0
    return int(value) if value == int(value) else value


GRADE_TOKEN = re.compile(r"(博雅)|(碩博|碩|博|專)|(\d)(?:\s*-\s*(\d|碩|博))?|([^\d,\-\s碩博專]+)")


def grades_of(class_name):
    """把「電機系3,4,碩1,2」變成 '34M'。1~5 是大學部年級，M 是碩博士班。"""
    text = re.sub(r"[(（][^)）]*[)）]", "", class_name or "")
    found, graduate, after_digit = set(), False, False
    for is_boya, level, first, last, name in GRADE_TOKEN.findall(text):
        if first:
            if graduate:
                found.add("M")
            elif last in ("碩", "博"):
                found.update(str(n) for n in range(int(first), 5))
                found.add("M")
            else:
                found.update(str(n) for n in range(int(first), int(last or first) + 1))
            after_digit = True
            continue
        if after_digit:
            graduate = False
        if level:
            graduate = True
        elif name.endswith("所"):
            graduate = True
        after_digit = False
    return "".join(sorted(found))


def parse_row(row, term):
    """API 一列有 12 欄：前 7 欄是給網頁看的 HTML，後 5 欄是純文字。"""
    info = row[6]
    course = {
        "id": row[7],
        "name": re.sub(r"\s+", " ", row[8]).strip(),
        "req": 3,
        "credit": credit_of(row[11], term),
        "time": re.sub(r"\s+", " ", row[9] or "").strip(),
        "teacher": (row[10] or "").strip(),
    }

    # 課名前面的數字：1 必修、2 必選修、3 選修
    match = re.search(r">\s*([123])-", row[1])
    if match:
        course["req"] = int(match.group(1))
    match = re.search(r"<small[^>]*>(.*?)</small>", row[1], re.S)
    if match and plain(match.group(1)) != course["name"]:
        course["en"] = plain(match.group(1))

    match = re.search(r'/view-dept/\d+/\d+/([^/"]+)/?"[^>]*>(.*?)</a>', info, re.S)
    dept_name = ""
    if match:
        course["dept"] = match.group(1)
        dept_name = plain(match.group(2))

    match = re.search(r'ti-school[^>]*></i>(.*?)(?:<br>|$)', info, re.S)
    if match:
        course["class"] = plain(match.group(1))
        grades = grades_of(course["class"])
        if grades:
            course["grades"] = grades

    match = re.search(r'ti-info-circle[^>]*></i>(.*)$', info, re.S)
    if match and plain(match.group(1)):
        course["note"] = plain(match.group(1))

    if "英語授課</span>" in info:
        course["eng"] = 1
    match = re.search(r"本課程已於\s*(\d{4}-\d\d-\d\d)\s*停開", plain(info))
    if match:
        course["stop"] = match.group(1)

    for key, label in (("limit", "上限"), ("now", "現選")):
        match = re.search(label + r"\s*(-?\d+)", plain(row[5]))
        if match:
            course[key] = int(match.group(1))

    return {key: value for key, value in course.items() if value not in ("", None)}, dept_name


# ---------- 抓取 ----------

def fetch_courses(year, term):
    courses, dept_names, start = {}, {}, 0
    while True:
        page = get_json(f"/api/course-list?year={year}&term={term}&start={start}&length={PAGE_SIZE}")
        for row in page["data"]:
            course, dept_name = parse_row(row, term)
            courses[course["id"]] = course
            if dept_name:
                dept_names[course["dept"]] = dept_name
        start += len(page["data"])
        if not page["data"] or start >= int(page["recordsTotal"]):
            break
        time.sleep(0.5)
    return [courses[key] for key in sorted(courses)], dept_names


def fetch_colleges(year, term, dept_names):
    """[[學院名稱, [系所代碼…]], …]，只留這學期真的有開課的系所。"""
    colleges, used = [], set()
    for college in get_json(f"/api/course-list?mode=dept&year={year}&term={term}"):
        codes = [college["college_code"]] + [dept["majrcode"] for dept in college["departments"]]
        codes = [code for code in dict.fromkeys(codes) if code in dept_names]
        if codes:
            colleges.append([college["college_label"], codes])
            used.update(codes)
    rest = sorted(set(dept_names) - used)
    if rest:
        colleges.append(["其他單位", rest])
    return colleges


def fetch_grading(year, term, course_id):
    detail = get_json(f"/api/course-detail?year={year}&term={term}&currcode={course_id}")
    items = []
    for entry in detail.get("grading") or []:
        name, scale = plain(entry.get("item")), plain(str(entry.get("scale") or ""))
        if name and scale not in ("", "0"):
            items.append([name, scale])
    return items


def pick_details(courses, known, mode):
    """平常每天只重抓七分之一，一週輪完一次；沒抓過的優先。"""
    ids = [course["id"] for course in courses]
    if mode == "all":
        return ids
    missing = [i for i in ids if i not in known]
    today = datetime.datetime.now(TAIPEI).weekday()
    rotate = [i for i in ids if i in known and int(i) % 7 == today]
    return (missing + rotate)[:int(mode)]


# ---------- 存檔 ----------

def read_json(path, default):
    return json.loads(path.read_text("utf-8")) if path.exists() else default


def write_lines(path, head, key, rows):
    """一筆資料一行，git 只會記錄真的有變的課。"""
    dump = lambda value: json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    lines = ",\n".join(rows if isinstance(rows, list) else [f"{dump(k)}:{dump(v)}" for k, v in rows.items()])
    opening, closing = ("[", "]") if isinstance(rows, list) else ("{", "}")
    header = "".join(f"{dump(k)}:{dump(v)},\n" for k, v in head.items())
    write_if_changed(path, "{" + header + f"{dump(key)}:{opening}\n{lines}\n{closing}}}\n")


def write_if_changed(path, text):
    if not path.exists() or path.read_text("utf-8") != text:
        path.write_text(text, "utf-8", newline="\n")


def update(year, term, detail_mode):
    code, label = f"{year}{term}", f"{year}-{term}"
    path = HERE / f"{code}.json"
    previous = read_json(path, {})
    courses, dept_names = fetch_courses(year, term)
    old = previous.get("courses", [])
    print(f"{label}：{len(courses)} 門課（上次 {len(old)} 門）", flush=True)

    if not old and len(courses) < MIN_COURSES and term in ("1", "2"):
        print(f"{label}：課還沒登入完，先不上架")
        return False
    if old and len(courses) < len(old) * MAX_SHRINK:
        raise SystemExit(f"{label}：課程數突然變少，可能是學校網站異常，保留舊資料")

    colleges = fetch_colleges(year, term, dept_names)
    updated = previous.get("updated")
    if courses != old or not updated:
        updated = datetime.datetime.now(TAIPEI).strftime("%Y-%m-%d %H:%M")
    dump = lambda value: json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    write_lines(path, {"semester": label, "updated": updated, "depts": dict(sorted(dept_names.items())), "colleges": colleges},
                "courses", [dump(course) for course in courses])

    grading_path = HERE / f"{code}.grading.json"
    grading = read_json(grading_path, {}).get("grading", {})
    alive = {course["id"] for course in courses}
    grading = {key: value for key, value in grading.items() if key in alive}
    todo = pick_details(courses, grading, detail_mode)
    failed = 0
    for count, course_id in enumerate(todo, 1):
        try:
            grading[course_id] = fetch_grading(year, term, course_id)
        except Exception as error:
            failed += 1
            print(f"  {course_id} 評分方式抓不到：{error}", flush=True)
            if failed >= 10:
                print("  失敗太多次，剩下的下次再抓")
                break
        if count % 200 == 0:
            print(f"  評分方式 {count}/{len(todo)}", flush=True)
            write_lines(grading_path, {}, "grading", dict(sorted(grading.items())))
        time.sleep(DETAIL_DELAY)
    write_lines(grading_path, {}, "grading", dict(sorted(grading.items())))
    return True


def write_index():
    semesters = []
    for path in HERE.glob("[0-9]*.json"):
        if re.fullmatch(r"\d{4}", path.stem):
            data = json.loads(path.read_text("utf-8"))
            semesters.append({"id": data["semester"], "updated": data["updated"], "count": len(data["courses"])})
    semesters.sort(key=lambda item: [int(part) for part in item["id"].split("-")], reverse=True)
    write_if_changed(HERE / "index.json", json.dumps({"semesters": semesters}, ensure_ascii=False, indent=1) + "\n")
    return semesters


def main():
    parser = argparse.ArgumentParser(description="東海大學課程資料爬蟲")
    parser.add_argument("semesters", nargs="*", help="例如 115-1；不寫就是最新學期")
    parser.add_argument("--details", default="1500", help="這次最多抓幾門課的評分方式，或 all")
    args = parser.parse_args()
    if args.details != "all" and not args.details.isdigit():
        parser.error("--details 要填數字或 all")

    targets = [tuple(item.split("-")) for item in args.semesters]
    if not targets:
        terms = [(item["year"], item["term"]) for item in get_json("/api/terms") if item["term"] in ("1", "2")]
        targets = sorted(terms, key=lambda item: (int(item[0]), int(item[1])), reverse=True)[:1]
        print("學校目前最新的學期：" + "-".join(targets[0]))
    for year, term in targets:
        update(year, term, args.details)
    print("網頁上的學期：" + "、".join(item["id"] for item in write_index()))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
