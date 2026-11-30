"""A chart block read by the client's rules (client/src/lib/chart-spec.ts and
its tests): a block is a chart in both places or in neither."""

import pytest

from notes.shared.charts import MAX_SERIES, Chart, csv_cells, is_chart_info, parse_chart

EXPENSES = """type: bar
title: Expenses by month
Month, Food, Transport
Jan, 120, 40
Feb, 90, 55
Mar, 140, 30
"""


def _chart(source: str) -> Chart:
    chart = parse_chart(source)
    assert chart is not None
    return chart


def test_a_chart_reads_its_settings_then_its_csv() -> None:
    assert parse_chart(EXPENSES) == Chart(
        type="bar",
        title="Expenses by month",
        unit="",
        label="Month",
        columns=("Food", "Transport"),
        rows=(("Jan", "120", "40"), ("Feb", "90", "55"), ("Mar", "140", "30")),
    )


def test_settings_take_any_case_trimmed_and_the_last_one_wins() -> None:
    chart = _chart(
        "  TYPE :  Line \nTitle:  Weight, kg  \nUnit: kg\nStacked: TRUE\n"
        "type: area\n\nDay, Me\n\nMon, 80\n"
    )
    assert (chart.type, chart.title, chart.unit) == ("area", "Weight, kg", "kg")


def test_the_settings_end_at_the_first_line_that_is_not_one() -> None:
    chart = _chart("type: bar\nTime, Count\n10:00, 3\n11:30, 5")
    assert [row[0] for row in chart.rows] == ["10:00", "11:30"]


def test_a_fence_is_a_chart_by_the_first_word_of_its_info_string() -> None:
    assert is_chart_info("chart")
    assert is_chart_info(" Chart  title=x")
    assert not is_chart_info("charts")
    assert not is_chart_info("")


def test_csv_cells_are_trimmed_and_may_be_quoted() -> None:
    assert csv_cells("  a ,b,  c  ") == ["a", "b", "c"]
    assert csv_cells("a,,b,") == ["a", "", "b", ""]
    assert csv_cells('"Paris, France", 12, "say ""hi"""') == [
        "Paris, France",
        "12",
        'say "hi"',
    ]
    assert csv_cells('  "  padded  "  , x') == ["  padded  ", "x"]
    assert csv_cells('5" screen, 3') == ['5" screen', "3"]
    assert csv_cells('"open, 1') is None
    assert csv_cells('"closed" too, 1') is None


def test_numbers_have_a_point_for_decimals_a_sign_and_an_exponent() -> None:
    chart = _chart(
        "type: line\nX, Y\na, 1.5\nb, -2\nc, +.25\nd, 3.\ne, 1e3\nf, -2.5E-2"
    )
    values = [row[1] for row in chart.rows]
    assert values == ["1.5", "-2", "+.25", "3.", "1e3", "-2.5E-2"]


@pytest.mark.parametrize(
    "cell",
    ["12abc", '"1,5"', "", "NaN", "Infinity", "0x10", "1 000", "€5", "1e999", "١٢"],
)
def test_anything_else_is_not_a_number(cell: str) -> None:
    assert parse_chart(f"type: bar\nX, Y\na, {cell}") is None


@pytest.mark.parametrize(
    "source",
    [
        pytest.param("title: x\nA, B\na, 1", id="no type"),
        pytest.param("type: donut\nA, B\na, 1", id="unknown type"),
        pytest.param("type: bar\ntilte: Oops\nA, B\na, 1", id="unknown setting"),
        pytest.param("type: bar\nstacked: yes\nA, B\na, 1", id="stacked not a flag"),
        pytest.param("type: bar", id="no data"),
        pytest.param("type: bar\nMonth, Food", id="no rows"),
        pytest.param("type: bar\nMonth\nJan", id="no series"),
        pytest.param("type: bar\nMonth, Food, \nJan, 1, 2", id="unnamed column"),
        pytest.param('type: bar\nCity, People\n"Paris, 2', id="open quote"),
        pytest.param("type: bar\nMonth, Food, Rent\nJan, 1, 2\nFeb, 3", id="short row"),
        pytest.param("type: bar\nMonth, Food\nJan, 1, 2", id="long row"),
        pytest.param("type: scatter\nHeight, Weight\ntall, 75", id="scatter x"),
        pytest.param("type: pie\nX, Y\na, 3\nb, -1", id="negative slice"),
        pytest.param("type: pie\nX, Y\na, 0\nb, 0", id="empty pie"),
        pytest.param(
            "type: pie\nX, Y\n" + "\n".join(f"s{i}, 1" for i in range(MAX_SERIES + 1)),
            id="too many slices",
        ),
        pytest.param(
            "type: line\nX, "
            + ", ".join(f"S{i}" for i in range(MAX_SERIES + 1))
            + "\na, "
            + ", ".join("1" for _ in range(MAX_SERIES + 1)),
            id="too many series",
        ),
    ],
)
def test_a_block_the_client_refuses_is_not_a_chart(source: str) -> None:
    assert parse_chart(source) is None


def test_a_scatter_reads_its_first_column_as_numbers() -> None:
    chart = _chart("type: scatter\nHeight, Weight\n180, 75\n165.5, 60")
    assert chart.rows == (("180", "75"), ("165.5", "60"))


def test_a_pie_keeps_its_first_series_only() -> None:
    chart = _chart("type: pie\nBrowser, Share, Other\nFirefox, 30, 1\nChrome, 70, 2")
    assert chart.columns == ("Share",)
    assert chart.rows == (("Firefox", "30"), ("Chrome", "70"))
    assert _chart("type: pie\nX, Y\na, 0\nb, 2").rows == (("a", "0"), ("b", "2"))


def test_windows_line_ends_and_a_quoted_label_column() -> None:
    chart = _chart('type: bar\r\n, "Sales, EUR"\r\n"Prague, CZ", 10\r\n')
    assert chart.label == ""
    assert chart.columns == ("Sales, EUR",)
    assert chart.rows == (("Prague, CZ", "10"),)
