export const visionFiles = {
  blocked: "CellAttribute_Vbl",
  shrub: "CellAttribute_Vsh",
  unrevealable: "CellAttribute_Vur",
} as const;
export const creepFiles = {
  placed: "CellAttribute_Cpl",
  disallowed: "CellAttribute_Cda",
} as const;
export const pathingFiles = {
  noPathing: "CellAttribute_Pnp",
  ground: "CellAttribute_Pgr",
  noBuilding: "CellAttribute_Pnb",
  noBurrowing: "CellAttribute_Pde",
  cliffBlocking: "CellAttribute_Pcl",
  shallowWater: "CellAttribute_Pws",
  deepWater: "CellAttribute_Pwd",
} as const;
