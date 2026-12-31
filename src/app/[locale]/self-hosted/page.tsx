import { translatedSiteRoute } from "@/components/site/site-route";

const route = translatedSiteRoute("selfHosted");
export const generateMetadata = route.generateMetadata;
export default route.Page;
