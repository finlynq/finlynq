import { englishSiteRoute } from "@/components/site/site-route";

const route = englishSiteRoute("landing");
export const generateMetadata = route.generateMetadata;
export default route.Page;
