import { ModelMeasurements } from "../assets/measurement.js";
import { DecorPalette } from "../placement/decorPalette.js";

/** Resolve assets against the same staged copy and CASC view as placement. */
export function worldPalette(
  browse: ConstructorParameters<typeof DecorPalette>[0],
  copy: ConstructorParameters<typeof ModelMeasurements>[0],
  casc: ConstructorParameters<typeof ModelMeasurements>[1],
) {
  return new DecorPalette(browse, new ModelMeasurements(copy, casc), undefined, true);
}
