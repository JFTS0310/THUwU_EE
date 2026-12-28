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


if __name__ == "__main__":
    unittest.main()
