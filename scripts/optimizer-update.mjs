import process from "node:process";
import console from "node:console";
import { optimizerRuntime } from "../dist/modules/optimizer/runtime.js";
const channel = process.argv[2];
if (channel && !["--release", "--main"].includes(channel)) throw Error("Use --release or --main");
if (channel) process.env.SC2_DATA_HELPER_CHANNEL = channel.slice(2);
console.log(JSON.stringify(await optimizerRuntime(true), null, 2));
