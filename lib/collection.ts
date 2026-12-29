// Keep these admin-only reference documents separate from publishable guides.
export type CollectionItem = {
  id: string;
  section: string;
  category: string;
  title: string;
  url: string;
  updated: string;
  keywords: string[];
  productIds: string[];
  guideIds: string[];
  summary: string;
  searchBody?: string;
  sourceEmpty?: boolean;
  mediaCount: number;
  linkCount: number;
  order: number;
};

export type CollectionArticle = CollectionItem & {
  text: string;
  blocks: {
    type: "heading" | "text" | "code" | "image" | "video" | "link" | "table";
    text: string;
    url?: string;
  }[];
  notes: string[];
};

export type CollectionIndex = {
  version: string;
  title: string;
  sourceUrl: string;
  items: CollectionItem[];
};

// Keep the admin reader and printable export consistent.
const labels = new Map(
  Object.entries({
    产品使用: "Product use",
    售后处理: "After-sales service",
    开发帮助: "Development",
    购买帮助: "Purchasing",
    激活与绑定: "Activation and binding",
    "维修服务（国内）": "Repairs in mainland China",
    产品序列号: "Serial numbers",
    异常排查: "Fault diagnosis",
    问题排障: "Troubleshooting",
    基础知识: "Fundamentals",
    开源项目: "Open-source projects",
    客户需求: "Customer requests",
    组件类: "Components",
    购买: "Orders",
    支付交易: "Payments",
  }),
);
export const label = (name: string) =>
  name
    .split(/\s*›\s*/)
    .map((part) => labels.get(part) || part)
    .join(" › ");

export const inlineOrigins = new Set([
  "https://doc-cdn.unitree.com",
  "https://oss-global-cdn.unitree.com",
]);

export function externalUrl(value?: string) {
  if (
    !value ||
    !/^https?:\/\//i.test(value) ||
    /[\u0000-\u001f\u007f\\]/.test(value)
  )
    return null;
  try {
    const url = new URL(value);
    return url.username || url.password ? null : url;
  } catch {
    return null;
  }
}

// Only this deep link may appear on the customer side. Never expose sourceUrl
// of imported PDFs, cloud files, or other private reference material.
export function isHelpUrl(input?: string): input is string {
  return (
    !!input &&
    /^https:\/\/serviceconsole\.unitree\.com\/index\.html#\/help\/[a-zA-Z0-9_.%+-]+$/.test(
      input,
    )
  );
}
