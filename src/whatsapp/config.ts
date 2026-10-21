import { baileysAuthDirectory } from './baileys/auth.js';
export interface BaileysConfig { provider: 'baileys'; authDir: string }
export type WhatsAppRuntimeConfig = WhatsAppConfig | BaileysConfig;

export interface WhatsAppWebhookConfig {
    appSecret: string;
    verifyToken: string;
    wabaId: string;
    phoneNumberId: string;
}
export interface WhatsAppConfig extends WhatsAppWebhookConfig {
    graphApiVersion: string;
    accessToken: string;
}
function required(env: NodeJS.ProcessEnv, name: string): string {
    const value = env[name]?.trim();
    if (!value) throw new Error(`${name} is required for WhatsApp`);
    return value;
}
/** Inbound-only configuration does not grant or require outbound API access. */
export function loadWhatsAppWebhookConfig(env: NodeJS.ProcessEnv): WhatsAppWebhookConfig {
    const config = {
        appSecret: required(env, 'WHATSAPP_APP_SECRET'), verifyToken: required(env, 'WHATSAPP_VERIFY_TOKEN'),
        wabaId: required(env, 'WHATSAPP_WABA_ID'), phoneNumberId: required(env, 'WHATSAPP_PHONE_NUMBER_ID'),
    };
    if (!/^\d{1,64}$/.test(config.wabaId) || !/^\d{1,64}$/.test(config.phoneNumberId))
        throw new Error('WhatsApp business asset IDs must be numeric strings');
    if (config.verifyToken.length < 16 || config.appSecret.length < 16)
        throw new Error('WhatsApp webhook secrets must contain at least 16 characters');
    return config;
}
export function loadWhatsAppConfig(env: NodeJS.ProcessEnv): WhatsAppRuntimeConfig | undefined {
    const enabled = env.WHATSAPP_ENABLED?.trim() ?? 'false';
    if (!['true', 'false'].includes(enabled))
        throw new Error('WHATSAPP_ENABLED must be true or false');
    if (enabled === 'false')
        return undefined;
    const provider = env.WHATSAPP_PROVIDER?.trim() ?? 'baileys';
    if (provider === 'baileys')
        return { provider, authDir: baileysAuthDirectory(env) };
    if (provider !== 'cloud_api')
        throw new Error('WHATSAPP_PROVIDER must be baileys or cloud_api');
    const config = {
        graphApiVersion: required(env, 'WHATSAPP_GRAPH_API_VERSION'), accessToken: required(env, 'WHATSAPP_ACCESS_TOKEN'),
        ...loadWhatsAppWebhookConfig(env),
    };
    if (!/^v[1-9][0-9]*\.0$/.test(config.graphApiVersion))
        throw new Error('WHATSAPP_GRAPH_API_VERSION must be an explicit Graph version');
    return config;
}
