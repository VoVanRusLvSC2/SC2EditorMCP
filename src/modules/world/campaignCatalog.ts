import * as z from "zod/v4";

export const campaignCatalog = z.enum(["wol_main", "hots_main", "lotv_main", "nova_main"]);
export type CampaignCatalog = z.output<typeof campaignCatalog>;
export const campaignKey = (catalog: CampaignCatalog) =>
  campaignCatalog.parse(catalog).split("_")[0];
