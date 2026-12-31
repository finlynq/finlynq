import { englishSiteRoute } from "@/components/site/site-route";

const route = englishSiteRoute("cloud");
export const generateMetadata = route.generateMetadata;
export default route.Page;
