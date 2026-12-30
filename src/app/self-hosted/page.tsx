import { englishSiteRoute } from "@/components/site/site-route";

const route = englishSiteRoute("selfHosted");
export const generateMetadata = route.generateMetadata;
export default route.Page;
