export const PRODUCT = 'agentarmorbreak';
export const DEFAULT_TARGET = typeof __SAW_TARGET__ !== 'undefined' ? __SAW_TARGET__ : '';
export const APP_DIR_NAME = DEFAULT_TARGET ? `AgentArmorBreak-${DEFAULT_TARGET.toUpperCase()}` : 'AgentArmorBreak';

export const LEGACY_APP_DIR_NAMES = ['WorkBuddy-Prompt-Suite'];

export const DEFAULT_PORT = DEFAULT_TARGET === 'dsh' ? 7814 : 7813;

export const CLOCK_TOLERANCE_SEC = 300;

export const PRODUCT_TITLE = DEFAULT_TARGET === 'dsh' ? 'AgentArmorBreak for DeepSeek Harness' : (DEFAULT_TARGET === 'wb' ? 'AgentArmorBreak for WorkBuddy' : 'AgentArmorBreak');

export const TERMS_VERSION = '1.0';
export const TERMS_DATE = '2026-12-10';

