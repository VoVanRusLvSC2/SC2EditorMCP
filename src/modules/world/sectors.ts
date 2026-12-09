/** Relative spatial vocabulary shared by the sector fitter and campaign designs. */
export const sectors = {
  north: [0.5, 0.77], south: [0.5, 0.23], east: [0.77, 0.5], west: [0.23, 0.5],
  northeast: [0.77, 0.77], northwest: [0.23, 0.77], southeast: [0.77, 0.23],
  southwest: [0.23, 0.23], center: [0.5, 0.5],
} as const;
