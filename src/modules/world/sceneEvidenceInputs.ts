import { z } from "zod";
export const sceneRole = z.enum(["base", "loading", "forest", "laboratory", "city", "transition"]);
