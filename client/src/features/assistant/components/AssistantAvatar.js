import React from 'react';
import { Avatar } from '@mui/material';
import SmartToyIcon from '@mui/icons-material/SmartToy';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import SupportAgentIcon from '@mui/icons-material/SupportAgent';
import PsychologyIcon from '@mui/icons-material/Psychology';
import FaceIcon from '@mui/icons-material/Face';
import PetsIcon from '@mui/icons-material/Pets';
import RocketLaunchIcon from '@mui/icons-material/RocketLaunch';
import EmojiObjectsIcon from '@mui/icons-material/EmojiObjects';
import { getUploadedFileUrl } from '../../dynamic-modules/api/moduleRecordsApi';
import { t } from '../../../i18n';

// Avatars the assistant can have besides an uploaded image (same keys as the server's AVATAR_PRESETS)
export const AVATAR_PRESETS = [
    { key: 'robot', get label() { return t('Robot'); }, Icon: SmartToyIcon, color: '#6366f1' },
    { key: 'sparkles', get label() { return t('Sparkles'); }, Icon: AutoAwesomeIcon, color: '#14b8a6' },
    { key: 'support', get label() { return t('Support agent'); }, Icon: SupportAgentIcon, color: '#0ea5e9' },
    { key: 'brain', get label() { return t('Brain'); }, Icon: PsychologyIcon, color: '#ec4899' },
    { key: 'face', get label() { return t('Face'); }, Icon: FaceIcon, color: '#f59e0b' },
    { key: 'pet', get label() { return t('Pet'); }, Icon: PetsIcon, color: '#84cc16' },
    { key: 'rocket', get label() { return t('Rocket'); }, Icon: RocketLaunchIcon, color: '#ef4444' },
    { key: 'idea', get label() { return t('Idea'); }, Icon: EmojiObjectsIcon, color: '#8b5cf6' }
];

/**
 * The assistant's avatar: `value` is "preset:<key>" or the path of an uploaded image (/upload/…).
 */
export default function AssistantAvatar({ value, size = 40, name = 'Assistant', sx }) {
    if (value && value.startsWith('/upload/')) {
        return <Avatar src={getUploadedFileUrl(value)} alt={name} sx={{ width: size, height: size, ...sx }} />;
    }
    const preset = AVATAR_PRESETS.find((p) => `preset:${p.key}` === value) || AVATAR_PRESETS[0];
    return (
        <Avatar alt={name} sx={{ width: size, height: size, bgcolor: preset.color, color: '#fff', ...sx }}>
            <preset.Icon sx={{ fontSize: size * 0.58 }} />
        </Avatar>
    );
}
