import { useLoaderData } from "react-router";
import type { SiteStats } from "@topka/contracts/site";
import { apiGet } from "../lib/api.server";
import { SITE, siteCopy } from "@topka/industry/site";
import type { Route } from "./+types/about";
import { localeOf, messages } from "../lib/i18n";
import { organizationLd, pageMeta } from "../lib/seo";
import { AboutView, type ContactSettings } from "../features/about/about-view";

/** Shared caches may keep this page for five minutes. */
export function headers() {
  return { "Cache-Control": "public, max-age=0, s-maxage=300, stale-while-revalidate=600" };
}


export async function loader({ request }: { request: Request }) {
  const [contact, stats] = await Promise.all([
    apiGet<ContactSettings>("/api/site/contact", { signal: request.signal }).catch((): ContactSettings => ({ wechatQr: null, feishuQr: null, makerAvatar: null })),
    apiGet<SiteStats>("/api/site/stats", { signal: request.signal }).catch(() => null),
  ]);
  return { contact, stats };
}

export const meta: Route.MetaFunction = ({ matches }) => {
  const locale = localeOf(matches);
  const t = messages(locale).about;
  return pageMeta({ title: t.metaTitle, description: t.metaDescription(SITE.name, siteCopy(locale).description), path: "/about", image: "/og/pages/about.png", jsonLd: organizationLd(), locale });
};

export default function AboutPage() {
  const { contact, stats } = useLoaderData<typeof loader>();
  return <AboutView contact={contact} stats={stats} />;
}
