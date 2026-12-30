// @vitest-environment happy-dom
import { describe, expect, it } from "vite-plus/test";
import { cleanPastedHtml, htmlHasText } from "./paste.ts";

const squash = (html: string) => html.replace(/\n\s*/g, "").trim();

describe("cleanPastedHtml", () => {
  it("keeps Google Docs formatting but not its fonts and colours", () => {
    const html = `<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><h2 dir="ltr" style="line-height:1.38"><span style="font-size:16pt;font-family:Arial;color:#434343">Setup</span></h2><p dir="ltr"><span style="font-family:Arial;color:#ff0000;font-weight:700">Bold</span><span style="font-family:Arial"> and </span><span style="font-style:italic;color:#0000ff">italic</span> <a href="https://example.com" style="text-decoration:none"><span style="color:#1155cc;text-decoration:underline">link</span></a></p></b>`;
    expect(squash(cleanPastedHtml(html))).toBe(
      '<h2>Setup</h2><p><strong>Bold</strong> and <em>italic</em> <a href="https://example.com"><u>link</u></a></p>',
    );
  });

  it("rebuilds Word list paragraphs as nested lists", () => {
    const html = `<!--StartFragment--><p class=MsoListParagraphCxSpFirst style='mso-list:l0 level1 lfo1'><span style='font-family:Symbol;mso-list:Ignore'>·<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp; </span></span>First</p>
<p class=MsoListParagraphCxSpMiddle style='mso-list:l0 level2 lfo1'><span style='mso-list:Ignore'>o<span>&nbsp; </span></span>Nested</p>
<p class=MsoListParagraphCxSpLast style='mso-list:l0 level1 lfo1'><span style='mso-list:Ignore'>·<span>&nbsp; </span></span>Second<o:p></o:p></p>
<p class=MsoNormal><o:p>&nbsp;</o:p></p>
<p class=MsoListParagraph style='mso-list:l1 level1 lfo2'><span style='mso-list:Ignore'>1.<span>&nbsp; </span></span>Step</p><!--EndFragment-->`;
    expect(squash(cleanPastedHtml(html))).toBe(
      "<ul><li><p>First</p><ul><li><p>Nested</p></li></ul></li><li><p>Second</p></li></ul><ol><li><p>Step</p></li></ol>",
    );
  });

  it("keeps Excel tables, gives them a header row and drops styling", () => {
    const html = `<style>.xl65{color:red}</style><table border=0 width=200 style='border-collapse:collapse'><col width=64><tr height=20><td class=xl65 width=64>Name</td><td>Role</td></tr><tr><td>Mara</td><td style='font-weight:700'>Owner</td></tr></table>`;
    expect(squash(cleanPastedHtml(html))).toBe(
      "<table><tbody><tr><th>Name</th><th>Role</th></tr><tr><td>Mara</td><td>Owner</td></tr></tbody></table>",
    );
  });

  it("maps deep headings to level 3 and removes classes and fonts", () => {
    const html = `<h5 class="title" style="font-size:30px">Deep</h5><p class="lead"><font face="Comic Sans" color="red">Text</font></p>`;
    expect(squash(cleanPastedHtml(html))).toBe("<h3>Deep</h3><p>Text</p>");
  });

  it("leaves content copied inside the editor alone", () => {
    const html = `<p data-pm-slice="1 1 []"><span data-color="red">red</span></p>`;
    expect(cleanPastedHtml(html)).toBe(html);
  });

  it("turns people and dates into links, and no other address", () => {
    const chip = (href: string) =>
      `<p><span data-chip="person" data-href="${href}" data-label="@Ann">@Ann</span></p>`;
    expect(cleanPastedHtml(chip("/people/u1"))).toBe('<p><a href="/people/u1">@Ann</a></p>');
    expect(cleanPastedHtml(chip("/date/2027-01-15"))).toContain('href="/date/2027-01-15"');
    expect(cleanPastedHtml(chip("javascript:alert(1)"))).toBe("<p>@Ann</p>");
    expect(cleanPastedHtml(chip("https://evil.example"))).toBe("<p>@Ann</p>");
  });

  it("tells pictures from text", () => {
    expect(htmlHasText('<img src="x.png">')).toBe(false);
    expect(htmlHasText("<p>Hi</p>")).toBe(true);
  });
});
