/** World generation only needs component parsing, brush operations and native geometry edits.
 * Keep these synchronous and preserve the caller's edit order and mutable terrain identity. */
export { parseState, applyOperations, type TerrainState } from "../terrain/operations.js";
export { editNativeGeometry } from "../terrain/nativeGeometry.js";
export {worldGround,terrainCliffs,terrainRamps} from "../terrain/nativeGeometry.js";
