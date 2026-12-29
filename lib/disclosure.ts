import type { Entry, Guide } from "./types";

// Only screen the fields that can reach the help site. Source text stays
// intact so an editor can compare the proposed release against the original.
export function maskPublic(value: string) {
  return value
    .replace(/\b(?:https?|ftp):\/\/[^\s<>()]+/gi, "[link removed]")
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "[email removed]")
    .replace(
      /\b(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?\b|\b(?:[\da-f]{2}[:-]){5}[\da-f]{2}\b/gi,
      (match: string, offset: number, source: string) => {
        const versionContext =
          /(?:\bversion|\bmotion control(?: below)?|\bai_sport)\s*$/i.test(
            source.slice(0, offset),
          );
        return !match.includes(":") &&
          versionContext &&
          /^(?:[0-9]\.){3}\d{1,3}$/.test(match)
          ? match
          : "[address removed]";
      },
    )
    .replace(
      /\b(?:sk-[\w-]{10,}|gh[pousr]_[\w-]+|Bearer\s+[\w.+/=-]+|(?:serial number|S\/?N|device id|employee|user(?:name)?|account|password|secret|API[ -]?key|token|passcode|SSID|access key)\s*(?:[:=]|\bis\b(?!\s+(?:on (?:the|its)|printed (?:above|on)|signed in|authorized to)\b))\s*[^,;\n]+)/gi,
      "[private detail removed]",
    )
    .replace(
      /\b(?:YSN[\w-]{5,}|(?:G1|R1|H2|Go2)_(?=[a-z0-9]*\d)[a-z0-9]{4,}|1[3-9]\d{9})\b/gi,
      "[identifier removed]",
    )
    .replace(
      /(?:账号|密码|密钥|员工|工号|序列号)\s*[:：=]\s*[^\n，。]+/g,
      "[private detail removed]",
    );
}

export function checkRelease(e: Entry) {
  const fields = [
    e.title,
    e.summary,
    e.warning || "",
    ...e.codes,
    ...e.keywords,
    ...e.steps.flatMap((s) => [s.title, s.body, s.check || ""]),
    ...(e.figures || []).map((f) => f.caption),
  ];
  const redactions = fields.filter(
    (value) => maskPublic(value) !== value,
  ).length;
  const withheld =
    (e.withheldFigures || 0) +
    e.steps.filter(
      (s) =>
        s.image && !s.image.startsWith("/guides/") && s.imageReviewed !== true,
    ).length;
  return { redactions, withheld };
}

export function publicCopy(g: Guide): Guide {
  const referenceOnly =
    (g.steps.length > 0 &&
      g.steps.every((s) => maskPublic(s.body).trim() === "[link removed]")) ||
    !!g.reference ||
    g.quality === "conflict" ||
    g.quality === "missing";
  return {
    id: g.id,
    version: g.version,
    products: g.products,
    mode: referenceOnly ? "answer" : g.mode,
    updatedAt: g.updatedAt,
    quality: g.quality,
    reference: g.reference,
    citation: referenceOnly ? undefined : g.citation,
    title: maskPublic(g.title),
    summary: maskPublic(g.summary),
    warning: g.warning && maskPublic(g.warning),
    codes: g.codes.map(maskPublic),
    keywords: g.keywords.map(maskPublic),
    figures: g.figures?.map((f) => ({ ...f, caption: maskPublic(f.caption) })),
    steps: referenceOnly
      ? []
      : g.steps.map(({ imageReviewed, image, ...step }) => ({
          ...step,
          title: maskPublic(step.title),
          body: maskPublic(step.body),
          check: step.check && maskPublic(step.check),
          image:
            image?.startsWith("/guides/") || imageReviewed === true
              ? image
              : undefined,
        })),
  };
}
