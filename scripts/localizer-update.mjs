import process from "node:process";
import console from "node:console";
import { localizerRuntime } from "../dist/modules/localization/runtime.js";
const channel = process.argv[2];
if (channel && !["--release", "--main"].includes(channel)) throw Error("Use --release or --main");
if (channel) process.env.SC2_LOCALIZER_CHANNEL = channel.slice(2);
console.log(JSON.stringify(await localizerRuntime(true), null, 2));
