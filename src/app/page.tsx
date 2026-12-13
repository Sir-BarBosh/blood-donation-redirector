import { headers } from "next/headers";
import RedirectPage from "./redirect-page";
import { determineRedirectTarget } from "@/lib/redirect";

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;
  const headersList = await headers();
  const { redirectUrl, countryCodeOverride } = await determineRedirectTarget({
    countryParam: params.country,
    headersList,
  });

  return (
    <RedirectPage
      redirectUrl={redirectUrl}
      countryCode={countryCodeOverride}
    />
  );
}
