// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { drawChart } from "../chart";
import { CHART_ERRORS, CHART_LABELS, fillText } from "../chart-spec";
import { PROSE } from "../prose";

/** Draw a block, then parse the HTML back into a DOM to ask questions of it. */
function draw(source: string): HTMLDivElement {
  const host = document.createElement("div");
  host.innerHTML = drawChart(source);
  return host;
}

const lines = (...rows: string[]) => rows.join("\n");

/** The groups that hold a series' marks, in order. */
const seriesGroups = (svg: Element) => Array.from(svg.querySelectorAll("g")).filter((g) => g.querySelector(":scope > path"));

const EXPENSES = lines(
  "type: bar",
  "title: Expenses by month",
  "Month, Food, Transport",
  "Jan, 120, 40",
  "Feb, 90, 55",
  "Mar, 140, 30",
);

describe("a bar chart", () => {
  it("draws a bar per value, a legend per series, and a table of the data", () => {
    const host = draw(EXPENSES);
    const figure = host.querySelector("figure")!;
    expect(figure.className).toBe(PROSE.chart);
    expect(figure.querySelector("figcaption")!.textContent).toBe("Expenses by month");

    const svg = figure.querySelector("svg")!;
    expect(svg.getAttribute("viewBox")).toBe("0 0 640 320");
    expect(svg.querySelectorAll("path")).toHaveLength(6);
    // A colour per series, from the palette in order.
    const groups = seriesGroups(svg);
    expect(groups.map((g) => g.getAttribute("class"))).toEqual([PROSE.chartSeries[0], PROSE.chartSeries[1]]);

    const legend = Array.from(figure.querySelectorAll(`.${PROSE.chartLegendItem.split(" ")[0]}`));
    expect(legend.map((item) => item.textContent)).toEqual(["Food", "Transport"]);

    const table = figure.querySelector("details table")!;
    expect(Array.from(table.querySelectorAll("th")).map((th) => th.textContent)).toEqual(["Month", "Food", "Transport"]);
    expect(Array.from(table.querySelectorAll("tbody tr")).map((tr) => tr.textContent)).toEqual([
      "Jan12040",
      "Feb9055",
      "Mar14030",
    ]);
    expect(figure.querySelector("summary")!.textContent).toBe(fillText(CHART_LABELS.data));
  });

  it("is an image to a screen reader, named by its title and what it shows", () => {
    const svg = draw(EXPENSES).querySelector("svg")!;
    const name = `Expenses by month: ${fillText(CHART_LABELS.summaryBy, {
      type: fillText(CHART_LABELS.types.bar),
      series: "Food, Transport",
      label: "Month",
    })}`;
    expect(svg.getAttribute("role")).toBe("img");
    expect(svg.getAttribute("aria-label")).toBe(name);
    expect(svg.firstElementChild!.tagName.toLowerCase()).toBe("title");
    expect(svg.firstElementChild!.textContent).toBe(name);
  });

  it("gives every bar its value as a tooltip, the unit after it", () => {
    const svg = draw(lines("type: bar", "unit: EUR", "Month, Food, Transport", "Jan, 120, 40")).querySelector("svg")!;
    const tips = Array.from(svg.querySelectorAll("path > title")).map((t) => t.textContent);
    expect(tips).toEqual(["Jan · Food: 120 EUR", "Jan · Transport: 40 EUR"]);
    expect(Array.from(svg.querySelectorAll("text")).map((t) => t.textContent)).toContain("EUR");
  });

  it("needs no legend for one series, and draws no bar for a zero", () => {
    const host = draw(lines("type: bar", "Month, Food", "Jan, 120", "Feb, 0", "Mar, -30"));
    expect(host.querySelector("svg")!.querySelectorAll("path")).toHaveLength(2);
    expect(host.querySelector(`.${PROSE.chartLegend.split(" ")[0]}`)).toBeNull();
  });

  it("stands the bars on zero: a negative one hangs below it", () => {
    const svg = draw(lines("type: bar", "X, Y", "up, 10", "down, -10")).querySelector("svg")!;
    const [up, down] = Array.from(svg.querySelectorAll("path")).map((p) => p.getAttribute("d")!);
    // Both start from the same baseline: "M x,base V …".
    const base = (d: string) => Number(/^M[\d.]+,([\d.]+)/.exec(d)![1]);
    expect(base(up!)).toBe(base(down!));
    const end = (d: string) => Number(/V([\d.]+)/.exec(d)![1]);
    expect(end(up!)).toBeLessThan(base(up!));
    expect(end(down!)).toBeGreaterThan(base(down!));
  });

  it("stacks a row's values into one bar when asked", () => {
    const svg = draw(lines("type: bar", "stacked: true", "Month, Food, Transport", "Jan, 120, 40", "Feb, 90, 55")).querySelector(
      "svg",
    )!;
    const paths = Array.from(svg.querySelectorAll("path"));
    expect(paths).toHaveLength(4);
    const left = (p: Element) => /^M([\d.]+),/.exec(p.getAttribute("d")!)![1];
    // Food and Transport of one month share an x.
    const [food, transport] = seriesGroups(svg);
    expect(Array.from(food!.querySelectorAll("path")).map(left)).toEqual(
      Array.from(transport!.querySelectorAll("path")).map(left),
    );
  });

  it("writes in full below 10 000 and compactly from there", () => {
    const small = Array.from(draw(lines("type: bar", "X, Y", "a, 1200")).querySelectorAll("svg > g > text"));
    expect(small.map((t) => t.textContent)).toContain("1,200");
    const big = Array.from(draw(lines("type: bar", "X, Y", "a, 25000")).querySelectorAll("svg > g > text"));
    expect(big.map((t) => t.textContent)).toContain("25k");
  });

  it("thins out row labels that would run into each other, and shortens long ones", () => {
    const rows = Array.from({ length: 60 }, (_, i) => `Row number ${i}, ${i}`);
    const svg = draw(lines("type: bar", "X, Y", ...rows)).querySelector("svg")!;
    const labels = Array.from(svg.querySelectorAll("text[text-anchor=middle]"));
    expect(labels.length).toBeGreaterThan(1);
    expect(labels.length).toBeLessThan(60);
    const long = draw(lines("type: bar", "X, Y", "An extraordinarily long category name, 1")).querySelector(
      "text[text-anchor=middle]",
    )!;
    expect(long.firstChild!.textContent).toMatch(/…$/);
    expect(long.querySelector("title")!.textContent).toBe("An extraordinarily long category name");
  });
});

describe("a line, an area, a scatter", () => {
  it("draws a line per series and a dot per point", () => {
    const svg = draw(lines("type: line", "Day, Me, You", "Mon, 1, 2", "Tue, 3, 1", "Wed, 2, 2")).querySelector("svg")!;
    expect(svg.querySelectorAll("path")).toHaveLength(2);
    expect(svg.querySelectorAll("circle")).toHaveLength(6);
    expect(svg.querySelector("circle > title")!.textContent).toBe("Mon · Me: 1");
  });

  it("leaves the dots off a long line", () => {
    const rows = Array.from({ length: 50 }, (_, i) => `${i}, ${i % 7}`);
    const svg = draw(lines("type: line", "X, Y", ...rows)).querySelector("svg")!;
    expect(svg.querySelectorAll("path")).toHaveLength(1);
    expect(svg.querySelectorAll("circle")).toHaveLength(0);
  });

  it("fills an area under each line, stacked or not", () => {
    const source = ["Day, Me, You", "Mon, 1, 2", "Tue, 3, 1"];
    for (const stacked of ["false", "true"]) {
      const svg = draw(lines("type: area", `stacked: ${stacked}`, ...source)).querySelector("svg")!;
      expect(svg.querySelectorAll("path[fill=currentColor]")).toHaveLength(2);
      expect(svg.querySelectorAll("path[fill=none]")).toHaveLength(2);
      expect(svg.querySelectorAll("circle")).toHaveLength(4);
    }
  });

  it("places a scatter's points by both numbers", () => {
    const svg = draw(lines("type: scatter", "Height, Weight", "150, 50", "170, 65", "190, 90")).querySelector("svg")!;
    const dots = Array.from(svg.querySelectorAll("circle"));
    expect(dots).toHaveLength(3);
    const cx = dots.map((d) => Number(d.getAttribute("cx")));
    const cy = dots.map((d) => Number(d.getAttribute("cy")));
    expect(cx[0]).toBeLessThan(cx[1]!);
    expect(cx[1]).toBeLessThan(cx[2]!);
    expect(cy[0]).toBeGreaterThan(cy[1]!);
    expect(dots[0]!.querySelector("title")!.textContent).toBe("Height 150 · Weight: 50");
  });

  it("gives one value repeated a little room rather than a flat axis", () => {
    const svg = draw(lines("type: line", "X, Y", "a, 5", "b, 5")).querySelector("svg")!;
    const ticks = Array.from(svg.querySelectorAll("text[text-anchor=end]")).map((t) => Number(t.textContent));
    expect(Math.min(...ticks)).toBeLessThan(5);
    expect(Math.max(...ticks)).toBeGreaterThan(5);
  });
});

describe("a pie", () => {
  it("draws a slice per row with a value, and a legend with each share", () => {
    const host = draw(lines("type: pie", "title: Browsers", "Browser, Share", "Firefox, 25", "Chrome, 75", "Lynx, 0"));
    const svg = host.querySelector("svg")!;
    expect(svg.getAttribute("viewBox")).toBe("0 0 240 240");
    expect(svg.querySelectorAll("path")).toHaveLength(2);
    expect(svg.querySelector("path > title")!.textContent).toBe("Firefox: 25 (25%)");
    const legend = Array.from(host.querySelectorAll(`.${PROSE.chartLegendItem.split(" ")[0]}`));
    expect(legend.map((item) => item.textContent)).toEqual(["Firefox25%", "Chrome75%", "Lynx0%"]);
  });
});

describe("the note's words in a chart", () => {
  const EVIL = "<img src=x onerror=alert(1)>";

  it("are text, never markup — in the title, the labels, the series and the table", () => {
    const sources = [
      lines("type: bar", `title: ${EVIL}`, `unit: ${EVIL}`, `"${EVIL}", "${EVIL}", B`, `"${EVIL}", 1, 2`),
      lines("type: pie", `title: ${EVIL}`, `X, "${EVIL}"`, `"${EVIL}", 1`),
      lines("type: scatter", `title: ${EVIL}`, `X, "${EVIL}"`, "1, 1"),
    ];
    for (const source of sources) {
      const host = draw(source);
      expect(host.querySelector("img")).toBeNull();
      for (const el of Array.from(host.querySelectorAll("*"))) {
        for (const attr of Array.from(el.attributes)) expect(attr.name.startsWith("on")).toBe(false);
      }
      expect(host.querySelector("figcaption")!.textContent).toBe(EVIL);
      expect(host.querySelector("svg")!.getAttribute("aria-label")).toContain(EVIL);
      expect(host.querySelector("table")!.textContent).toContain(EVIL);
    }
  });

  it("are text in the error box, too", () => {
    const host = draw(lines(`type: ${EVIL}`, "A, B", "a, 1"));
    expect(host.querySelector("img")).toBeNull();
    expect(host.textContent).toContain(fillText(CHART_ERRORS.unknownType, { type: EVIL.toLowerCase() }));
    expect(host.querySelector("pre")!.textContent).toBe(lines(`type: ${EVIL}`, "A, B", "a, 1"));
  });
});

describe("a block that is not a chart", () => {
  it("says what is wrong over its source as code, and draws nothing", () => {
    const source = lines("type: bar", "Month, Food", "Jan, lots");
    const host = draw(source);
    const box = host.firstElementChild!;
    expect(box.className).toBe(PROSE.chartError);
    expect(box.textContent).toContain(fillText(CHART_ERRORS.heading));
    expect(box.textContent).toContain(fillText(CHART_ERRORS.notNumber, { line: 3, value: "lots" }));
    expect(box.querySelector("pre code")!.textContent).toBe(source);
    expect(host.querySelector("figure")).toBeNull();
  });
});
