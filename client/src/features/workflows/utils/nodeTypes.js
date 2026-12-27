import PlayArrowRoundedIcon from '@mui/icons-material/PlayArrowRounded';
import StopRoundedIcon from '@mui/icons-material/StopRounded';
import EditNoteIcon from '@mui/icons-material/EditNote';
import MailOutlineIcon from '@mui/icons-material/MailOutlined';
import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutlined';
import ScheduleIcon from '@mui/icons-material/Schedule';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import { t } from '../../../i18n';

/*
 * The steps of the Workflow Designer palette. `group` sorts them in the palette; `inputs` / `outputs`
 * say whether arrows may point to / leave the step.
 */
export const NODE_TYPES = {
    start: {
        get label() { return t('Start Event'); },
        get group() { return t('Events'); },
        get description() { return t('Starts the workflow when a record is saved and its conditions hold.'); },
        color: '#16a34a',
        icon: PlayArrowRoundedIcon,
        shape: 'event',
        inputs: false,
        outputs: true,
        defaultConfig: () => ({ event: 'save', match: 'all', conditions: [] })
    },
    change_fields: {
        get label() { return t('Change Field Values'); },
        get group() { return t('Actions'); },
        get description() { return t('Sets fields of the record to new values.'); },
        color: '#2563eb',
        icon: EditNoteIcon,
        shape: 'task',
        inputs: true,
        outputs: true,
        defaultConfig: () => ({ assignments: [{ field: '', value: '' }] })
    },
    send_email: {
        get label() { return t('Send Email'); },
        get group() { return t('Actions'); },
        get description() { return t('Sends an email through an outbound account.'); },
        color: '#d97706',
        icon: MailOutlineIcon,
        shape: 'task',
        inputs: true,
        outputs: true,
        defaultConfig: () => ({ to: '', cc: '', subject: '', body: '', accountId: '' })
    },
    show_message: {
        get label() { return t('Show Message'); },
        get group() { return t('Actions'); },
        get description() { return t('Shows a message to the user who saved the record.'); },
        color: '#7c3aed',
        icon: ChatBubbleOutlineIcon,
        shape: 'task',
        inputs: true,
        outputs: true,
        defaultConfig: () => ({ severity: 'info', display: 'toast', title: '', message: '' })
    },
    ai_prompt: {
        get label() { return t('AI Operation'); },
        get group() { return t('Actions'); },
        get description() { return t('Sends a prompt built from the record to the AI and writes the answer into fields.'); },
        color: '#db2777',
        icon: AutoAwesomeIcon,
        shape: 'task',
        inputs: true,
        outputs: true,
        defaultConfig: () => ({ prompt: '', model: '', outputs: [{ field: '', instructions: '', default: '' }] })
    },
    timer: {
        get label() { return t('Timer'); },
        get group() { return t('Flow'); },
        get description() { return t('Waits for a set time before running the steps after it.'); },
        color: '#0891b2',
        icon: ScheduleIcon,
        shape: 'event',
        inputs: true,
        outputs: true,
        defaultConfig: () => ({ amount: 1, unit: 'hours', recheck: false })
    },
    stop: {
        get label() { return t('Stop Event'); },
        get group() { return t('Events'); },
        get description() { return t('Ends the workflow branch.'); },
        color: '#dc2626',
        icon: StopRoundedIcon,
        shape: 'event',
        inputs: true,
        outputs: false,
        defaultConfig: () => ({})
    }
};

export const PALETTE_GROUPS = [
    { get title() { return t('Events'); }, types: ['start', 'stop'] },
    { get title() { return t('Actions'); }, types: ['change_fields', 'send_email', 'show_message', 'ai_prompt'] },
    { get title() { return t('Flow'); }, types: ['timer'] }
];

const UNIT_LABELS = {
    minutes: (amount) => (amount === 1 ? t('1 minute') : t('{amount} minutes', { amount })),
    hours: (amount) => (amount === 1 ? t('1 hour') : t('{amount} hours', { amount })),
    days: (amount) => (amount === 1 ? t('1 day') : t('{amount} days', { amount }))
};

// "3 days"
export const describeDelay = ({ amount = 1, unit = 'hours' } = {}) => (UNIT_LABELS[unit] || UNIT_LABELS.hours)(Number(amount));

// Size of a step on the stage, in stage pixels
export const NODE_SIZE = {
    task: { width: 200, height: 72 },
    event: { width: 160, height: 56 }
};

export const sizeOf = (node) => NODE_SIZE[NODE_TYPES[node.type]?.shape || 'task'];

// Where arrows attach: the right middle (out) and left middle (in) of a step
export const outPort = (node) => {
    const { width, height } = sizeOf(node);
    return { x: node.x + width, y: node.y + height / 2 };
};

export const inPort = (node) => {
    const { height } = sizeOf(node);
    return { x: node.x, y: node.y + height / 2 };
};

const EVENT_LABELS = { get create() { return t('When created'); }, get update() { return t('When updated'); }, get save() { return t('When created or updated'); } };

// One line describing what a configured step does, shown on the stage
export const summarizeNode = (node, fieldLabel = (name) => name) => {
    const config = node.config || {};
    switch (node.type) {
        case 'start': {
            const conditions = config.conditions || [];
            return `${EVENT_LABELS[config.event] || EVENT_LABELS.save}${conditions.length ? ` · ${conditions.length === 1 ? t('1 condition') : t('{count} conditions', { count: conditions.length })}` : ''}`;
        }
        case 'change_fields': {
            const fields = (config.assignments || []).filter((assignment) => assignment.field).map((assignment) => fieldLabel(assignment.field));
            return fields.length ? t('Set {fields}', { fields: fields.join(', ') }) : t('No fields chosen');
        }
        case 'send_email':
            return config.to ? t('To {to}', { to: config.to }) : t('No recipient');
        case 'show_message':
            return config.message ? config.message : t('No message');
        case 'ai_prompt': {
            const fields = (config.outputs || []).filter((output) => output.field).map((output) => fieldLabel(output.field));
            return fields.length ? t('AI fills {fields}', { fields: fields.join(', ') }) : t('No fields chosen');
        }
        case 'timer':
            return config.recheck ? t('Wait {delay}, if still matching', { delay: describeDelay(config) }) : t('Wait {delay}', { delay: describeDelay(config) });
        case 'stop':
            return t('End');
        default:
            return '';
    }
};

let counter = 0;
export const newId = (prefix) => {
    counter += 1;
    return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}`;
};

