import type { CampaignDesign } from "./campaignDesign.js";
// Aggregate only. Reproduce with scripts/world-region-evidence.py.
// Direct unit-enter registrations, one positive circle per unique region.
export const regionStudies = [
  {
    id: "traynor01",
    components: {
      "mapscript.galaxy": "62c341a9c567453df930328a349514d7fce16588ee2e580a50c80f452c676cb3",
      regions: "1f3488c91497cff8035df1c6a9523d5998bc3334f319ea0cbaa217d45757f84d",
      "t3terrain.xml": "0c1d992d7854d3398130c9c3c735ee3dc72f30dca7f1a9c71c4e217a5550e09e",
    },
    regions: 69,
    ramps: 2,
    directRegions: 65,
    missingRegions: 0,
    entryBindings: 14,
    entryRegions: 14,
    singleCircles: 7,
    medianRadius: 5.0,
    medianNeighbour: 19.62,
  },
  {
    id: "traynor02",
    components: {
      "mapscript.galaxy": "758ad9402fb7fbfaee5b02db8d5529fe3c2a4c638d5ee4ab06a4cbdc228eed64",
      regions: "a0b90966da110463ddee44bf40e3ae842a76e81862bdc529f74fc50fd3957205",
      "t3terrain.xml": "5a0906eb578c34d8851f17ae26cb20354bc4e355ba0a07494f38ebc602b3670f",
    },
    regions: 31,
    ramps: 1,
    directRegions: 31,
    missingRegions: 0,
    entryBindings: 9,
    entryRegions: 9,
    singleCircles: 6,
    medianRadius: 1.17,
    medianNeighbour: 21.18,
  },
  {
    id: "traynor03",
    components: {
      "mapscript.galaxy": "cb62dce95570664f3b4f8d472f154b592f6f71f49e0ee42322785e39a625ebeb",
      regions: "9d60bfd5e94c01c56f4d0c5ed4493a871efe828eb8bf43dfd25e1c9466c156dd",
      "t3terrain.xml": "2ff3214f28323c445199cef70f739356c236f06c2f4c6fce0db5d5b3e3849cff",
    },
    regions: 69,
    ramps: 6,
    directRegions: 69,
    missingRegions: 0,
    entryBindings: 10,
    entryRegions: 10,
    singleCircles: 10,
    medianRadius: 5.97,
    medianNeighbour: 13.39,
  },
  {
    id: "thanson01",
    components: {
      "mapscript.galaxy": "26cc13c19e3cf7f030f8a398f050816c33a712c92a36da4cf75894cf751b860d",
      regions: "54d9cd955616676d7418dba173d1347d19d6289314a48ba4fc2b70239de03227",
      "t3terrain.xml": "0f0255b450c3af9c60d371eed442975043aac156022138509f70c493e3e67ff4",
    },
    regions: 52,
    ramps: 5,
    directRegions: 51,
    missingRegions: 0,
    entryBindings: 13,
    entryRegions: 13,
    singleCircles: 5,
    medianRadius: 8.65,
    medianNeighbour: 43.68,
  },
  {
    id: "thanson02",
    components: {
      "mapscript.galaxy": "02f7f49cd106d227a940d769982751f66daada608eddbefa5a05ed7976220c36",
      regions: "345d0f5b9bb344f7b1dfd40aa3e52d25f77bea261076668715415fb78aca644c",
      "t3terrain.xml": "f2bc2558ef27d8ce22083df727261d007cda0eafbafe6d36f898a1a418d53569",
    },
    regions: 42,
    ramps: 9,
    directRegions: 40,
    missingRegions: 0,
    entryBindings: 15,
    entryRegions: 15,
    singleCircles: 8,
    medianRadius: 13.51,
    medianNeighbour: 30.64,
  },
  {
    id: "thorner01",
    components: {
      "mapscript.galaxy": "1776eb72e3395fb52f35c74273b421986b11fea18282e9e6e27bfaffa9c16c31",
      regions: "c777916db812f11812d7d1e6fcbfd928f3cdf5229785182f2886bec75ef4da1b",
      "t3terrain.xml": "01086756576f310b6b8a4fa305ae4d5d8f2b83c90db76e20bf57c2b0ebc9178e",
    },
    regions: 5,
    ramps: 10,
    directRegions: 5,
    missingRegions: 0,
    entryBindings: 1,
    entryRegions: 1,
    singleCircles: 0,
    medianRadius: null,
    medianNeighbour: null,
  },
  {
    id: "thorner03",
    components: {
      "mapscript.galaxy": "664db62a1d18e92691b1ce47711df5b833f504146b3868a808106e8e0ec06a6e",
      regions: "59132a18e9945dc9a2bb24a04c3eaa3d88276939b42cef84af7e167d992e9e95",
      "t3terrain.xml": "1671cb297e1a40608875a312f96a1e46bc76b5d64e0b5b02eb6ecb76f6445d7f",
    },
    regions: 28,
    ramps: 8,
    directRegions: 26,
    missingRegions: 0,
    entryBindings: 9,
    entryRegions: 9,
    singleCircles: 2,
    medianRadius: 4.55,
    medianNeighbour: 93.23,
  },
  {
    id: "thorner05s",
    components: {
      "mapscript.galaxy": "2a8a95dbaab9dccc20faaa724e64cc7ae5e1d59b89d409c0815d1d500808fa61",
      regions: "5a2b4db5ce4ac9bb646ab17bd0567a63b2fa51690993f3ae16f425ad5960fad8",
      "t3terrain.xml": "f6b60a0c4ab7a4344c207d757438fbd63a11d1adc7f954b6bca2fe586edcb649",
    },
    regions: 160,
    ramps: 8,
    directRegions: 107,
    missingRegions: 0,
    entryBindings: 50,
    entryRegions: 46,
    singleCircles: 32,
    medianRadius: 4.1,
    medianNeighbour: 7.27,
  },
  {
    id: "ttosh01",
    components: {
      "mapscript.galaxy": "8d9f562a68cacd626c2f95f473b7ab90be8f147b867ea65841fccb6022c6a320",
      regions: "cf695308e3e49c2f9081b483b74beafca82422419a83c4ab4960f51d600b1b13",
      "t3terrain.xml": "5661b4142a78de81020ee90d5b072076f8404eb8a266bbe26638a6cb9bfe76a7",
    },
    regions: 67,
    ramps: 13,
    directRegions: 67,
    missingRegions: 0,
    entryBindings: 11,
    entryRegions: 11,
    singleCircles: 8,
    medianRadius: 5.57,
    medianNeighbour: 26.04,
  },
  {
    id: "ttosh02",
    components: {
      "mapscript.galaxy": "d6ad231b4816407db651fee0e6eff08f6fd71834c3c986eecd8ef49c6c1bceb9",
      regions: "c656b6c3cb4889a6dafaae76da3818eec2d37881f5ddf8cdf4ee243a83a2a6ee",
      "t3terrain.xml": "fd7ba427049a48f77ac4d4c29b9447e3ccc8815dc4453e08664606a67c70c30b",
    },
    regions: 44,
    ramps: 7,
    directRegions: 31,
    missingRegions: 0,
    entryBindings: 2,
    entryRegions: 2,
    singleCircles: 2,
    medianRadius: 4.38,
    medianNeighbour: 16.43,
  },
  {
    id: "ttychus02",
    components: {
      "mapscript.galaxy": "a7e56e486c58886adb22de121f636c758915ac81b16655a6b804b00d1c4fb113",
      regions: "749c8462f54d6650cf31c6e5421635c8b860030323629f583d06ed4c6cf4329a",
      "t3terrain.xml": "47664fa11ca781081e1bec30d566448a48f4086ff6ed39c654c23f64fae53168",
    },
    regions: 25,
    ramps: 10,
    directRegions: 25,
    missingRegions: 0,
    entryBindings: 7,
    entryRegions: 7,
    singleCircles: 2,
    medianRadius: 5.24,
    medianNeighbour: 33.68,
  },
  {
    id: "ttychus04",
    components: {
      "mapscript.galaxy": "5409514a31c2fd17d53452e5146a300df3c78c48d9712ac8be1f26a0d31bce57",
      regions: "40707d7584864e9fbadb3cd4389947a49d4f36aae76e7fdb14258d42a6fe3db2",
      "t3terrain.xml": "fc4be139ebcf25476ce593b81856f3162e054e9ee503428fbdb108af0ceff187",
    },
    regions: 19,
    ramps: 9,
    directRegions: 19,
    missingRegions: 0,
    entryBindings: 1,
    entryRegions: 1,
    singleCircles: 1,
    medianRadius: 20.55,
    medianNeighbour: null,
  },
  {
    id: "tvalerian02b",
    components: {
      "mapscript.galaxy": "2af7d6ee2284b1ceb475ccfe18d8d85e249989577522809b788730471af151a8",
      regions: "6dfd708d352c0486964eae055f9ef0b236034fd69acac6d31231680fd44569ff",
      "t3terrain.xml": "dd25d0283536ea4a1bb1da1e156bd8709178637134b97156d71b2c717e0b00b7",
    },
    regions: 63,
    ramps: 16,
    directRegions: 60,
    missingRegions: 0,
    entryBindings: 3,
    entryRegions: 3,
    singleCircles: 0,
    medianRadius: null,
    medianNeighbour: null,
  },
  {
    id: "tvalerian03",
    components: {
      "mapscript.galaxy": "737e1d70e86258cc88837ec2238493e8bde8fd9c713ab77a35563cece0271463",
      regions: "85441c6c971394ab22b4a2d0fbd3011f322814416e3e53664773922d54563128",
      "t3terrain.xml": "d83b0635794569f69265da67ac58999ccc2addd0274bc1c8be230bf36d73342f",
    },
    regions: 39,
    ramps: 14,
    directRegions: 38,
    missingRegions: 0,
    entryBindings: 6,
    entryRegions: 6,
    singleCircles: 1,
    medianRadius: 9.63,
    medianNeighbour: null,
  },
] as const;
export type RegionStudy = (typeof regionStudies)[number];

export function spacingEvidence(
  original: CampaignDesign,
  fitted: CampaignDesign,
  study: RegionStudy,
) {
  const active = new Set([...original.beats, ...original.sideObjectives].map((b) => b.site));
  const variable = new Set(original.sites.filter((s) => typeof s.at === "string").map((s) => s.id));
  const sites = fitted.sites.filter((s) => active.has(s.id));
  const observed = sites.flatMap((s) => {
    if (!variable.has(s.id) || typeof s.at === "string" || sites.length < 2) return [];
    const [x, y] = s.at;
    const spans = sites.flatMap((other) =>
      other === s || typeof other.at === "string"
        ? []
        : [Math.hypot(x - other.at[0], y - other.at[1])],
    );
    return spans.length ? [{ id: s.id, nearest: Math.round(100 * Math.min(...spans)) / 100 }] : [];
  });
  const source = { ...study };
  const target = study.medianNeighbour;
  if (study.singleCircles < 5 || !target || study.missingRegions)
    return { source, observed, status: "insufficient_samples", penalty: 0 };
  if (!observed.length) return { source, observed, status: "fixed_or_isolated", penalty: 0 };
  // A weak preference. Never change task radii, triggers, encounters or pinned coordinates.
  const error = observed.reduce(
    (n, v) => n + Math.min(1, Math.abs(Math.log(Math.max(0.01, v.nearest) / target))),
    0,
  );
  return {
    source,
    observed,
    status: "soft_preference",
    penalty: Math.round((1000 * 0.35 * error) / observed.length) / 1000,
  };
}
