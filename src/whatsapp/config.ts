export interface WhatsAppConfig {
    graphApiVersion: string;
    accessToken: string;
    appSecret: string;
    verifyToken: string;
    wabaId: string;
    phoneNumberId: string;
}
export function loadWhatsAppConfig(env: NodeJS.ProcessEnv): WhatsAppConfig | undefined {
    const enabled = env.WHATSAPP_ENABLED?.trim() ?? 'false';
    if (!['true', 'false'].includes(enabled))
        throw new Error('WHATSAPP_ENABLED must be true or false');
    if (enabled === 'false')
        return undefined;
    const required = (name: string) => {
        const value = env[name]?.trim();
        if (!value)
            throw new Error(`${name} is required when WHATSAPP_ENABLED=true`);
        return value;
    };
    const config = {
        graphApiVersion: required('WHATSAPP_GRAPH_API_VERSION'), accessToken: required('WHATSAPP_ACCESS_TOKEN'),
        appSecret: required('WHATSAPP_APP_SECRET'), verifyToken: required('WHATSAPP_VERIFY_TOKEN'),
        wabaId: required('WHATSAPP_WABA_ID'), phoneNumberId: required('WHATSAPP_PHONE_NUMBER_ID'),
    };
    if (!/^v[1-9][0-9]*\.0$/.test(config.graphApiVersion))
        throw new Error('WHATSAPP_GRAPH_API_VERSION must be an explicit Graph version');
    if (!/^\d{1,64}$/.test(config.wabaId) || !/^\d{1,64}$/.test(config.phoneNumberId))
        throw new Error('WhatsApp business asset IDs must be numeric strings');
    if (config.verifyToken.length < 16 || config.appSecret.length < 16)
        throw new Error('WhatsApp webhook secrets must contain at least 16 characters');
    return config;
}
