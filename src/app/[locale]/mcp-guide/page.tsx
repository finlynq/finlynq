import { translatedSiteRoute } from "@/components/site/site-route";

const route = translatedSiteRoute("guide");
export const generateMetadata = route.generateMetadata;
export default route.Page;
