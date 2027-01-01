"""爬蟲的解析測試：python tests/test_crawler.py"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "course-data"))
import crawler  # noqa: E402


class CreditTest(unittest.TestCase):
    def test_uses_the_right_half(self):
        self.assertEqual(crawler.credit_of("3-0", "1"), 3)
        self.assertEqual(crawler.credit_of("0-2", "2"), 2)
        self.assertEqual(crawler.credit_of("3-3", "2"), 3)
        self.assertEqual(crawler.credit_of("0.5-0", "1"), 0.5)
        self.assertEqual(crawler.credit_of("", "1"), 0)


class GradeTest(unittest.TestCase):
    CASES = {
        "電機系1": "1",
        "電機系1A": "1",
        "電機系2-4": "234",
        "電機系3,4,碩1,2": "34M",
        "電機系3,電機碩1": "3M",
        "電機碩2-4": "M",
        "中文碩博1,2": "M",
        "化材,工工,環工,電機2": "2",
        "博雅,工學院2": "2",
        "博雅學程2-4": "234",
        "共選修1-4(文學院開)": "1234",
        "共選修1-博": "1234M",
        "理工學院3-碩(應數系開)": "34M",
        "資工系4,碩,專班1,2": "4M",
        "生醫博學程1,2": "M",
        "健運學程3,4健運所1,2": "34M",
        "工工系1A,1B": "1",
        "哲學專班1,2": "M",
        "微積分乙(一)必修學系": "",
        "農學院, 創藝學院1": "1",
    }

    def test_class_names(self):
        for name, expected in self.CASES.items():
            self.assertEqual(crawler.grades_of(name), expected, name)


class RowTest(unittest.TestCase):
    ROW = [
        '<a href="/view/115/1/1105" class="currcode">1105</a>',
        '<a href="/view/115/1/1105">3-智慧綠能工程專題</a><br><small class="text-muted">Smart &amp; Green Energy</small>',
        "1-0", "星期一/1[HT221]", '<a href="/view-teacher-profile/x">許銘全</a>',
        '<i></i>上限 40<br><i></i>現選 12<br><i></i>餘額 28',
        '本課程已於2026-09-17停開。<br><a href="/course-profile/36222">36222</a> <a href="/view-dept/115/1/360/"><i></i>電機工程學系</a> / '
        '<i class="ti ti-school me-1"></i>電機系2-4<br><span class="badge"><i></i>英語授課</span><br>'
        '<i class="ti ti-info-circle me-1"></i>人工加選。<b>英文</b>授課。',
        "1105", "智慧綠能工程專題 ", "一/1[HT221]", "許銘全", "1-0",
    ]

    def test_row(self):
        course, dept = crawler.parse_row(self.ROW, "1")
        self.assertEqual(dept, "電機工程學系")
        self.assertEqual(course, {
            "id": "1105", "name": "智慧綠能工程專題", "req": 3, "credit": 1, "time": "一/1[HT221]", "teacher": "許銘全",
            "en": "Smart & Green Energy", "dept": "360", "class": "電機系2-4", "grades": "234",
            "note": "人工加選。 英文 授課。", "eng": 1, "stop": "2026-09-17", "limit": 40, "now": 12,
        })


class EarlyTest(unittest.TestCase):
    PAGE = (
        "<table><thead><tr><td>限修</td></tr></thead>\n<td><font>★</font></td> "
        """<td><a href="#" onClick="window.open('http://desc.ithu.tw/115/2/1098', '_blank')">\n        1098&nbsp電子學（Ⅱ）</a> </td>"""
        "<td>田青禾*陳昱仁</td><td>電機系 2B,3</td><td>必修</td><td>0 - 3</td><td>&nbsp;&nbsp;二4&nbsp;&nbsp;二4.5&nbsp;&nbsp;五10</td>"
        "<td>B班</td><td><a href='x'>36030</a></td></tr></table>"
    )

    def test_row(self):
        self.assertEqual(crawler.parse_early(self.PAGE, "2", "360"), [{
            "id": "1098", "name": "電子學（Ⅱ）", "req": 1, "credit": 3, "time": "二/4,B,五/10", "teacher": "田青禾/陳昱仁",
            "dept": "360", "class": "電機系2B,3", "grades": "23", "note": "B班",
        }])

    def test_broken_page(self):
        with self.assertRaises(ValueError):
            crawler.parse_early("Internal Error", "2", "360")

    def test_grading(self):
        head = "東海大學教師授課計劃表 Course Plan of Tunghai University "
        row = "<tr><td>{}</td><td style='x'>{}</td><td>{}</td><td></td></tr>"
        table = "評分方式&nbsp;(Grading Policy)<br><table><tr><td>&nbsp;</td><td>項目</td><td><b>配分比例<br>Percentage</b></td><td>說明</td></tr>"
        page = head + table + row.format(1, "作業, 出席", "50%") + row.format(2, "期末考", "50%") + row.format(3, "", "0%") + "</table>"
        self.assertEqual(crawler.parse_early_grading(page), [["作業, 出席", "50"], ["期末考", "50"]])
        self.assertEqual(crawler.parse_early_grading(head), [])
        with self.assertRaises(ValueError):
            crawler.parse_early_grading("Service Unavailable")

    def test_time_with_rooms_stays(self):
        self.assertEqual(crawler.early_time("五/3[H103] 二/6,7[H104]"), "五/3[H103] 二/6,7[H104]")
        self.assertEqual(crawler.early_time(""), "")

    def test_teacher_order(self):
        courses = [{"id": "1", "teacher": "乙/甲"}, {"id": "2", "teacher": "丙"}, {"id": "3"}]
        crawler.keep_teacher_order(courses, [{"id": "1", "teacher": "甲/乙"}, {"id": "2", "teacher": "丁"}])
        self.assertEqual(courses, [{"id": "1", "teacher": "甲/乙"}, {"id": "2", "teacher": "丙"}, {"id": "3"}])

    def test_next_term(self):
        self.assertEqual(crawler.next_term("115", "1"), ("115", "2"))
        self.assertEqual(crawler.next_term("115", "2"), ("116", "1"))


if __name__ == "__main__":
    unittest.main()
