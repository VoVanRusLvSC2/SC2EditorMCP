// Aggregate measurements from local WoL archive surveys, keyed by archive SHA-256.
// Prop distance is the median nearest non-decal doodad distance within a 32-tile
// square at each ramp top. Plant spacing uses nearest tree, bush, plant or underbrush.
// Neither is a collision radius or a validated minimum clearance.
export const measuredReferences = [
  {
    id: "thanson01",
    revision: "9877f5421c07301c0813804ae774ee2832b07dfc6100c6f90bfe0c8d815587af",
    ramps: 5,
    measuredTops: 5,
    medianPropDistance: 2.92,
    plantSamples: 1775,
    medianPlantSpacing: 1.08,
  },
  {
    id: "thorner01",
    revision: "17937ed7b6f06a7c718b70edfd7aec010a13bc247eadf8e3da0dde6744cdec84",
    ramps: 10,
    measuredTops: 10,
    medianPropDistance: 3.19,
    plantSamples: 200,
    medianPlantSpacing: 1.85,
  },
  {
    id: "thorner02",
    revision: "359ffe7159a04cdb3dc1ad6c1ebe9120a01ad27b8494a225ec7c52f425b214ee",
    ramps: 8,
    measuredTops: 8,
    medianPropDistance: 5.19,
    plantSamples: 0,
    medianPlantSpacing: null,
  },
  {
    id: "thorner03",
    revision: "b47a19a9f34eb510eb4d1ea4205461b212da2358d30befdc5d69c39b12d83a43",
    ramps: 8,
    measuredTops: 8,
    medianPropDistance: 5.07,
    plantSamples: 0,
    medianPlantSpacing: null,
  },
  {
    id: "ttosh01",
    revision: "ddb0f1285588f5a607f3c2bd3448131d873275b57f7f609a381473b9cc33be96",
    ramps: 13,
    measuredTops: 13,
    medianPropDistance: 4.2,
    plantSamples: 248,
    medianPlantSpacing: 1.1,
  },
  {
    id: "ttosh02",
    revision: "4ca0caffef9f86e19559ba70442678c56459ccfce45d1b17519791750ce1dd66",
    ramps: 7,
    measuredTops: 7,
    medianPropDistance: 4.34,
    plantSamples: 1532,
    medianPlantSpacing: 1.41,
  },
  {
    id: "ttychus01",
    revision: "ebd84119dd0d428fd1717bffe2d8e169947515cc7b33a1cab365d599878285a2",
    ramps: 7,
    measuredTops: 7,
    medianPropDistance: 3.43,
    plantSamples: 183,
    medianPlantSpacing: 2.07,
  },
] as const;
