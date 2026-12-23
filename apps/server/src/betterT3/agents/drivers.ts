import type { AnyProviderDriver } from "@t3tools/provider-core/server/driver";

import { ChatGptDriver, type ChatGptDriverEnv } from "../../provider/Drivers/ChatGptDriver.ts";
import { GeminiDriver, type GeminiDriverEnv } from "../../provider/Drivers/GeminiDriver.ts";
import {
  FireworksDriver,
  LmStudioDriver,
  OpenAiCompatibleDriver,
  type OpenAiCompatibleDriverEnv,
} from "../../provider/Drivers/OpenAiCompatibleDriver.ts";
import { OpenAiDriver, type OpenAiDriverEnv } from "../../provider/Drivers/OpenAiDriver.ts";
import {
  OpenRouterDriver,
  type OpenRouterDriverEnv,
} from "../../provider/Drivers/OpenRouterDriver.ts";

export type BetterT3DriversEnv =
  | ChatGptDriverEnv
  | GeminiDriverEnv
  | OpenAiDriverEnv
  | OpenRouterDriverEnv
  | OpenAiCompatibleDriverEnv;

export const BETTER_T3_DRIVERS: ReadonlyArray<AnyProviderDriver<BetterT3DriversEnv>> = [
  ChatGptDriver,
  GeminiDriver,
  OpenAiDriver,
  OpenRouterDriver,
  OpenAiCompatibleDriver,
  LmStudioDriver,
  FireworksDriver,
];
