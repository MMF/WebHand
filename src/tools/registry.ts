import type { ToolSpec } from '../providers/types';
import askUser from './askUser';
import click from './click';
import done from './done';
import drag from './drag';
import handleDialog from './handleDialog';
import switchTab from './switchTab';
import tabsClose from './tabsClose';
import tabsCreate from './tabsCreate';
import tabsList from './tabsList';
import updatePlan from './updatePlan';
import uploadFile from './uploadFile';
import zoom from './zoom';
import find from './find';
import formInput from './formInput';
import getText from './getText';
import hover from './hover';
import keyPress from './keyPress';
import navigate from './navigate';
import readPage from './readPage';
import reload from './reload';
import screenshot from './screenshot';
import scroll from './scroll';
import typeText from './type';
import type { Tool } from './types';
import wait from './wait';

/** Tools that only look. */
export const READ_TOOLS: readonly Tool[] = [readPage, getText, find, screenshot, zoom];
/** Tools that act on the page. */
export const ACTION_TOOLS: readonly Tool[] = [click, typeText, keyPress, formInput, scroll, hover, drag, uploadFile, handleDialog, navigate, reload, wait];
/** Moving between the agent's own tabs. */
export const TAB_TOOLS: readonly Tool[] = [tabsList, switchTab, tabsCreate, tabsClose];
/** Talking to the user and finishing. */
export const TASK_TOOLS: readonly Tool[] = [askUser, updatePlan, done];

/** Every tool, in the order they're described to the model. */
export const TOOLS: readonly Tool[] = [...READ_TOOLS, ...ACTION_TOOLS, ...TAB_TOOLS, ...TASK_TOOLS];

export const toolByName = (name: string): Tool | undefined => TOOLS.find((t) => t.name === name);

export const toolSpecs = (tools: readonly Tool[] = TOOLS): ToolSpec[] =>
  tools.map((t) => ({ name: t.name, description: t.description, parameters: t.schema }));
