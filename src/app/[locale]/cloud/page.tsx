import { translatedSiteRoute } from "@/components/site/site-route";

const route = translatedSiteRoute("cloud");
export const generateMetadata = route.generateMetadata;
export default route.Page;
