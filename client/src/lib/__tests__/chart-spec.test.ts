import { describe, expect, it } from "vitest";

import { CHART_ERRORS, csvCells, fillText, MAX_SERIES, parseChart, type Chart } from "../chart-spec";

function chart(source: string): Chart {
  const parsed = parseChart(source);
  if (!parsed.ok) throw new Error(`expected a chart, got: ${parsed.error}`);
  return parsed.chart;
}

function error(source: string): string {
  const parsed = parseChart(source);
  if (parsed.ok) throw new Error("expected an error, got a chart");
  return parsed.error;
}

const EXPENSES = ["type: bar", "title: Expenses by month", "Month, Food, Transport", "Jan, 120, 40", "Feb, 90, 55", "Mar, 140, 30"].join("\n");

describe("a chart block's settings", () => {
  it("read the type and the title, then the CSV", () => {
    expect(chart(EXPENSES)).toEqual({
      type: "bar",
      title: "Expenses by month",
      unit: "",
      stacked: false,
      label: "Month",
      categories: ["Jan", "Feb", "Mar"],
      xs: [],
      series: [
        { name: "Food", values: [120, 90, 140], raw: ["120", "90", "140"] },
        { name: "Transport", values: [40, 55, 30], raw: ["40", "55", "30"] },
      ],
    });
  });

  it("take keys in any case and values trimmed, the type in any case too", () => {
    const c = chart("  TYPE :  Line \nTitle:  Weight, kg  \nUnit: kg\nStacked: TRUE\nDay, Me\nMon, 80");
    expect(c.type).toBe("line");
    expect(c.title).toBe("Weight, kg");
    expect(c.unit).toBe("kg");
    expect(c.stacked).toBe(true);
  });

  it("let the last of a repeated setting win, and skip blank lines anywhere", () => {
    const c = chart("\ntype: line\n\ntype: area\n\nX, Y\n\na, 1\n\nb, 2\n");
    expect(c.type).toBe("area");
    expect(c.categories).toEqual(["a", "b"]);
  });

  it("end at the first line that is not a setting: later colons are data", () => {
    const c = chart("type: bar\nTime, Count\n10:00, 3\n11:30, 5");
    expect(c.categories).toEqual(["10:00", "11:30"]);
  });

  it("need a type, one of the five", () => {
    expect(error("title: x\nA, B\na, 1")).toBe(fillText(CHART_ERRORS.noType));
    expect(error("type: donut\nA, B\na, 1")).toBe(fillText(CHART_ERRORS.unknownType, { type: "donut" }));
  });

  it("refuse a setting they do not know, by its line", () => {
    expect(error("type: bar\ntilte: Oops\nA, B\na, 1")).toBe(
      fillText(CHART_ERRORS.unknownSetting, { line: 2, key: "tilte" }),
    );
  });

  it("take stacked as true or false only", () => {
    expect(chart("type: bar\nstacked: false\nA, B\na, 1").stacked).toBe(false);
    expect(error("type: bar\nstacked: yes please\nA, B\na, 1")).toBe(
      fillText(CHART_ERRORS.badStacked, { line: 2, value: "yes please" }),
    );
  });
});

describe("a chart block's CSV", () => {
  it("splits cells on commas, trimming the spaces around them", () => {
    expect(csvCells("  a ,b,  c  ")).toEqual(["a", "b", "c"]);
    expect(csvCells("a,,b,")).toEqual(["a", "", "b", ""]);
  });

  it("keeps commas and doubled quotes inside a quoted cell", () => {
    expect(csvCells('"Paris, France", 12, "say ""hi"""')).toEqual(["Paris, France", "12", 'say "hi"']);
    expect(csvCells('  "  padded  "  , x')).toEqual(["  padded  ", "x"]);
    expect(csvCells('5" screen, 3')).toEqual(['5" screen', "3"]);
  });

  it("refuses a quote left open, or text after a closing one", () => {
    expect(csvCells('"open, 1')).toBeNull();
    expect(csvCells('"closed" too, 1')).toBeNull();
    expect(error('type: bar\nCity, People\n"Paris, 2')).toBe(fillText(CHART_ERRORS.badQuote, { line: 3 }));
  });

  it("reads numbers with a point for decimals, a sign and an exponent", () => {
    const c = chart("type: line\nX, Y\na, 1.5\nb, -2\nc, +.25\nd, 3.\ne, 1e3\nf, -2.5E-2");
    expect(c.series[0]!.values).toEqual([1.5, -2, 0.25, 3, 1000, -0.025]);
    expect(c.series[0]!.raw).toEqual(["1.5", "-2", "+.25", "3.", "1e3", "-2.5E-2"]);
  });

  it("refuses anything else as a number, by its line", () => {
    for (const bad of ["12abc", "1,5", "", "NaN", "Infinity", "0x10", "1 000", "€5", "1e999"]) {
      const cell = bad.includes(",") ? `"${bad}"` : bad;
      expect(error(`type: bar\nX, Y\n\na, ${cell}`), bad).toBe(
        fillText(CHART_ERRORS.notNumber, { line: 4, value: bad }),
      );
    }
  });

  it("allows a quoted label with commas, and a label column with no name", () => {
    const c = chart('type: bar\n, "Sales, EUR"\n"Prague, CZ", 10');
    expect(c.label).toBe("");
    expect(c.series[0]!.name).toBe("Sales, EUR");
    expect(c.categories).toEqual(["Prague, CZ"]);
  });

  it("keeps repeated labels as rows of their own", () => {
    expect(chart("type: bar\nX, Y\na, 1\na, 2").categories).toEqual(["a", "a"]);
  });

  it("says what is missing: data, rows, a value column, a column's name", () => {
    expect(error("type: bar")).toBe(fillText(CHART_ERRORS.noData));
    expect(error("type: bar\n\n")).toBe(fillText(CHART_ERRORS.noData));
    expect(error("type: bar\nMonth, Food")).toBe(fillText(CHART_ERRORS.noRows));
    expect(error("type: bar\nMonth\nJan")).toBe(fillText(CHART_ERRORS.noSeries, { line: 2 }));
    expect(error("type: bar\nMonth, Food, \nJan, 1, 2")).toBe(
      fillText(CHART_ERRORS.unnamedColumn, { line: 2, column: 3 }),
    );
  });

  it("wants every row as long as the header", () => {
    expect(error("type: bar\nMonth, Food, Rent\nJan, 1, 2\nFeb, 3")).toBe(
      fillText(CHART_ERRORS.rowLength, { line: 4, found: 2, expected: 3 }),
    );
    expect(error("type: bar\nMonth, Food\nJan, 1, 2")).toBe(
      fillText(CHART_ERRORS.rowLength, { line: 3, found: 3, expected: 2 }),
    );
  });

  it(`draws at most ${MAX_SERIES} series`, () => {
    const names = Array.from({ length: MAX_SERIES + 1 }, (_, i) => `S${i}`);
    const source = `type: line\nX, ${names.join(", ")}\na, ${names.map(() => 1).join(", ")}`;
    expect(error(source)).toBe(fillText(CHART_ERRORS.tooManySeries, { max: MAX_SERIES, count: MAX_SERIES + 1 }));
  });

  it("reads Windows line ends", () => {
    expect(chart("type: bar\r\nX, Y\r\na, 1\r\n").series[0]!.values).toEqual([1]);
  });
});

describe("a scatter", () => {
  it("reads its first column as numbers too", () => {
    const c = chart("type: scatter\nHeight, Weight\n180, 75\n165.5, 60");
    expect(c.xs).toEqual([180, 165.5]);
    expect(c.categories).toEqual(["180", "165.5"]);
  });

  it("refuses a first column that is not numbers", () => {
    expect(error("type: scatter\nHeight, Weight\ntall, 75")).toBe(
      fillText(CHART_ERRORS.notNumber, { line: 3, value: "tall" }),
    );
  });
});

describe("a pie", () => {
  it("keeps its first series only", () => {
    const c = chart("type: pie\nBrowser, Share, Other\nFirefox, 30, 1\nChrome, 70, 2");
    expect(c.series).toEqual([{ name: "Share", values: [30, 70], raw: ["30", "70"] }]);
  });

  it(`has at most ${MAX_SERIES} slices`, () => {
    const rows = Array.from({ length: MAX_SERIES + 1 }, (_, i) => `s${i}, 1`).join("\n");
    expect(error(`type: pie\nX, Y\n${rows}`)).toBe(
      fillText(CHART_ERRORS.tooManySlices, { max: MAX_SERIES, count: MAX_SERIES + 1 }),
    );
  });

  it("cannot draw a negative slice, nor nothing at all", () => {
    expect(error("type: pie\nX, Y\na, 3\nb, -1")).toBe(fillText(CHART_ERRORS.negativeSlice, { line: 4, value: "-1" }));
    expect(error("type: pie\nX, Y\na, 0\nb, 0")).toBe(fillText(CHART_ERRORS.emptyPie));
    expect(chart("type: pie\nX, Y\na, 0\nb, 2").series[0]!.values).toEqual([0, 2]);
  });
});

describe("the error texts", () => {
  it("fill their placeholders, leaving unknown ones as they are", () => {
    expect(fillText("Line {line}: {what} {missing}", { line: 3, what: "x" })).toBe("Line 3: x {missing}");
  });

  it("are all filled in by the parser: no error comes out with a placeholder left", () => {
    const sources = [
      "type: bar\ntilte: x\nA, B\na, 1",
      "type: pie\nX, Y\na, -1",
      "type: bar\nMonth, Food, \nJan, 1, 2",
      "type: bar\nMonth, Food\nJan, 1, 2",
    ];
    for (const s of sources) expect(error(s)).not.toMatch(/\{\w+\}/);
  });
});

describe("in the page's language", () => {
  it("says what is wrong in Ukrainian and Czech too", async () => {
    const { setLocale } = await import("../i18n");
    try {
      setLocale("uk");
      expect(error("type: donut\nA, B\na, 1")).toBe("Невідомий тип графіка «donut». Можна line, bar, area, pie або scatter.");
      setLocale("cs");
      expect(error("type: bar\nA, B\na, lots")).toBe("Řádek 3: „lots“ není číslo.");
    } finally {
      setLocale("en");
    }
  });
});
