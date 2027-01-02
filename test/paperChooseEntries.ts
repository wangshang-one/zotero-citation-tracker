import type { OpenChooseWindow } from "../src/modules/paperData/viewContract";
import type {
  CountTicks,
  GroupTick,
  SetTick,
  TicksOf,
} from "./paperChooseTickContract";

import { openChooseWindow as open } from "../src/modules/paperData/chooseWindow";
import * as ticks from "../src/modules/paperData/ticks";
export const openChooseWindow: OpenChooseWindow = open;
export const ticksOf: TicksOf = ticks.ticksOf;
export const setTick: SetTick = ticks.setTick;
// Keep the regression runnable until ticks.ts returns the new duplicate count.
export const countTicks = ticks.countTicks as unknown as CountTicks;
export const groupTick: GroupTick = ticks.groupTick;
