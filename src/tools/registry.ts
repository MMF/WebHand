import type { ToolSpec } from '../providers/types';
import askUser from './askUser';
import click from './click';
import done from './done';
import drag from './drag';
import handleDialog from './handleDialog';
import switchTab from './switchTab';
import tabsClose from './tabsClose';
import tabsCloseAllOpened from './tabsCloseAllOpened';
import tabsCreate from './tabsCreate';
import tabsList from './tabsList';
import updatePlan from './updatePlan';
import uploadFile from './uploadFile';
import zoom from './zoom';
import look from './look';
import download from './download';
import extractTable from './extractTable';
import readConsole from './readConsole';
import readNetwork from './readNetwork';
import recordGif from './recordGif';
import resizeWindow from './resizeWindow';
import runJs from './runJs';
import bookmarks from './bookmarks';
import clipboardWrite from './clipboardWrite';
import extractData from './extractData';
import notes from './notes';
import readPdf from './readPdf';
import searchHistory from './searchHistory';
import selectText from './selectText';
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
export const READ_TOOLS: readonly Tool[] = [readPage, getText, find, screenshot, zoom, look, extractData, extractTable, readPdf, searchHistory, bookmarks, readConsole, readNetwork];
/** Tools that act on the page. */
export const ACTION_TOOLS: readonly Tool[] = [click, typeText, keyPress, formInput, scroll, hover, drag, uploadFile, handleDialog, navigate, reload, wait, selectText, clipboardWrite, download, resizeWindow, runJs];
/** Tools that exist only when the user turned them on in settings. */
export const OPT_IN_TOOLS: ReadonlySet<string> = new Set(['run_js']);
/** Moving between the agent's own tabs. */
export const TAB_TOOLS: readonly Tool[] = [tabsList, switchTab, tabsCreate, tabsClose, tabsCloseAllOpened];
/** Talking to the user and finishing. */
export const TASK_TOOLS: readonly Tool[] = [askUser, updatePlan, notes, recordGif, done];

/** Every tool, in the order they're described to the model. */
export const TOOLS: readonly Tool[] = [...READ_TOOLS, ...ACTION_TOOLS, ...TAB_TOOLS, ...TASK_TOOLS];
/** Page Q&A mode: read and answer, never act. */
export const QA_TOOLS: readonly Tool[] = [...READ_TOOLS.filter((t) => t.name !== 'search_history' && t.name !== 'bookmarks'), notes];

export const toolByName = (name: string): Tool | undefined => TOOLS.find((t) => t.name === name);

export const toolSpecs = (tools: readonly Tool[] = TOOLS): ToolSpec[] =>
  tools.map((t) => ({ name: t.name, description: t.description, parameters: t.schema }));
