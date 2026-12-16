import PlayArrowRoundedIcon from '@mui/icons-material/PlayArrowRounded';
import StopRoundedIcon from '@mui/icons-material/StopRounded';
import EditNoteIcon from '@mui/icons-material/EditNote';
import MailOutlineIcon from '@mui/icons-material/MailOutlined';
import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutlined';
import ScheduleIcon from '@mui/icons-material/Schedule';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';

/*
 * The steps of the Workflow Designer palette. `group` sorts them in the palette; `inputs` / `outputs`
 * say whether arrows may point to / leave the step.
 */
export const NODE_TYPES = {
    start: {
        label: 'Start Event',
        group: 'Events',
        description: 'Starts the workflow when a record is saved and its conditions hold.',
        color: '#16a34a',
        icon: PlayArrowRoundedIcon,
        shape: 'event',
        inputs: false,
        outputs: true,
        defaultConfig: () => ({ event: 'save', match: 'all', conditions: [] })
    },
    change_fields: {
        label: 'Change Field Values',
        group: 'Actions',
        description: 'Sets fields of the record to new values.',
        color: '#2563eb',
        icon: EditNoteIcon,
        shape: 'task',
        inputs: true,
        outputs: true,
        defaultConfig: () => ({ assignments: [{ field: '', value: '' }] })
    },
    send_email: {
        label: 'Send Email',
        group: 'Actions',
        description: 'Sends an email through an outbound account.',
        color: '#d97706',
        icon: MailOutlineIcon,
        shape: 'task',
        inputs: true,
        outputs: true,
        defaultConfig: () => ({ to: '', cc: '', subject: '', body: '', accountId: '' })
    },
    show_message: {
        label: 'Show Message',
        group: 'Actions',
        description: 'Shows a message to the user who saved the record.',
        color: '#7c3aed',
        icon: ChatBubbleOutlineIcon,
        shape: 'task',
        inputs: true,
        outputs: true,
        defaultConfig: () => ({ severity: 'info', display: 'toast', title: '', message: '' })
    },
    ai_prompt: {
        label: 'AI Operation',
        group: 'Actions',
        description: 'Sends a prompt built from the record to the AI and writes the answer into fields.',
        color: '#db2777',
        icon: AutoAwesomeIcon,
        shape: 'task',
        inputs: true,
        outputs: true,
        defaultConfig: () => ({ prompt: '', model: '', outputs: [{ field: '', instructions: '', default: '' }] })
    },
    timer: {
        label: 'Timer',
        group: 'Flow',
        description: 'Waits for a set time before running the steps after it.',
        color: '#0891b2',
        icon: ScheduleIcon,
        shape: 'event',
        inputs: true,
        outputs: true,
        defaultConfig: () => ({ amount: 1, unit: 'hours', recheck: false })
    },
    stop: {
        label: 'Stop Event',
        group: 'Events',
        description: 'Ends the workflow branch.',
        color: '#dc2626',
        icon: StopRoundedIcon,
        shape: 'event',
        inputs: true,
        outputs: false,
        defaultConfig: () => ({})
    }
};

export const PALETTE_GROUPS = [
    { title: 'Events', types: ['start', 'stop'] },
    { title: 'Actions', types: ['change_fields', 'send_email', 'show_message', 'ai_prompt'] },
    { title: 'Flow', types: ['timer'] }
];

const UNIT_LABELS = { minutes: ['minute', 'minutes'], hours: ['hour', 'hours'], days: ['day', 'days'] };

// "3 days"
export const describeDelay = ({ amount = 1, unit = 'hours' } = {}) => {
    const [one, many] = UNIT_LABELS[unit] || UNIT_LABELS.hours;
    return `${amount} ${Number(amount) === 1 ? one : many}`;
};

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

const EVENT_LABELS = { create: 'When created', update: 'When updated', save: 'When created or updated' };

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

// One line describing what a configured step does, shown on the stage
export const summarizeNode = (node, fieldLabel = (name) => name) => {
    const config = node.config || {};
    switch (node.type) {
        case 'start': {
            const conditions = config.conditions || [];
            return `${EVENT_LABELS[config.event] || EVENT_LABELS.save}${conditions.length ? ` · ${plural(conditions.length, 'condition')}` : ''}`;
        }
        case 'change_fields': {
            const fields = (config.assignments || []).filter((assignment) => assignment.field).map((assignment) => fieldLabel(assignment.field));
            return fields.length ? `Set ${fields.join(', ')}` : 'No fields chosen';
        }
        case 'send_email':
            return config.to ? `To ${config.to}` : 'No recipient';
        case 'show_message':
            return config.message ? config.message : 'No message';
        case 'ai_prompt': {
            const fields = (config.outputs || []).filter((output) => output.field).map((output) => fieldLabel(output.field));
            return fields.length ? `AI fills ${fields.join(', ')}` : 'No fields chosen';
        }
        case 'timer':
            return `Wait ${describeDelay(config)}${config.recheck ? ', if still matching' : ''}`;
        case 'stop':
            return 'End';
        default:
            return '';
    }
};

let counter = 0;
export const newId = (prefix) => {
    counter += 1;
    return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}`;
};

export const humanize = (name) => String(name || '').replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
