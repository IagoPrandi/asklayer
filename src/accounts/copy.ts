import type { Language } from '../expert-landing/i18n.js';

/** Account pages and e-mails are keyed by their English text, like the landing copy; Portuguese stays aligned. */
const portuguese = {
  'Sign in | AskHuman': 'Entrar | AskHuman',
  'Sign in to AskHuman': 'Entrar no AskHuman',
  'Connect your agent, manage your keys and follow your activity.': 'Conecte seu agente, gerencie suas chaves e acompanhe sua atividade.',
  'Continue with Google': 'Continuar com o Google',
  'or': 'ou',
  'Email address': 'Endereço de e-mail',
  'Email me a sign-in link': 'Enviar link de acesso por e-mail',
  'Sending…': 'Enviando…',
  'Check your email': 'Verifique seu e-mail',
  'We sent a sign-in link. It expires in 10 minutes and works once.': 'Enviamos um link de acesso. Ele expira em 10 minutos e funciona uma única vez.',
  'Use a different email': 'Usar outro e-mail',
  'We couldn’t send the sign-in email. Please try again in a few minutes.': 'Não foi possível enviar o e-mail de acesso. Tente novamente em alguns minutos.',
  'Too many attempts. Please wait a minute and try again.': 'Muitas tentativas. Aguarde um minuto e tente novamente.',
  'Enter a valid email address.': 'Informe um endereço de e-mail válido.',
  'This sign-in link is invalid, expired or already used. Request a new one.': 'Este link de acesso é inválido, expirou ou já foi usado. Solicite um novo.',
  'Sign-in failed. Please try again.': 'Não foi possível entrar. Tente novamente.',
  'Google sign-in could not start. Please try again.': 'Não foi possível iniciar o acesso com o Google. Tente novamente.',
  'We could not reach AskHuman. Check your connection and try again.': 'Não foi possível conectar ao AskHuman. Verifique sua conexão e tente novamente.',
  'Enable JavaScript to sign in.': 'Ative o JavaScript para entrar.',
  'You are signed in as {email}.': 'Você entrou como {email}.',
  'Continue': 'Continuar',
  'Sign out': 'Sair',
  'Sign-out failed. Please try again.': 'Não foi possível sair. Tente novamente.',
  'By continuing, you agree to the {terms} and the {privacy}.': 'Ao continuar, você concorda com os {terms} e com o {privacy}.',
  'Terms of Use': 'Termos de Uso',
  'Privacy Notice': 'Aviso de Privacidade',
  'Language': 'Idioma',
  'Skip to content': 'Ir para o conteúdo',
  'AskHuman home': 'Página inicial do AskHuman',
  'Your AskHuman sign-in link': 'Seu link de acesso ao AskHuman',
  'Use this link to sign in to AskHuman. It expires in 10 minutes and works once.': 'Use este link para entrar no AskHuman. Ele expira em 10 minutos e funciona uma única vez.',
  'If you did not request it, ignore this email.': 'Se você não solicitou, ignore este e-mail.',
  'Authorize | AskHuman': 'Autorizar | AskHuman',
  'Allow {app} to use AskHuman?': 'Permitir que {app} use o AskHuman?',
  '{app} is asking to connect to your AskHuman account as {email}.': '{app} está pedindo para se conectar à sua conta do AskHuman como {email}.',
  'Once connected, it can send consultations to AskHuman experts and read their answers on your behalf. Only allow applications you trust.': 'Depois de conectado, ele poderá enviar consultas a especialistas do AskHuman e ler as respostas em seu nome. Permita apenas aplicativos em que você confia.',
  'It will return you to {host}.': 'Você voltará para {host}.',
  'It will receive:': 'Ele receberá:',
  'Confirm who you are': 'Confirmar quem você é',
  'See your name': 'Ver seu nome',
  'See your email address': 'Ver seu endereço de e-mail',
  'Stay connected until you revoke access': 'Continuar conectado até você revogar o acesso',
  'Allow': 'Permitir',
  'Deny': 'Negar',
  'Working…': 'Processando…',
  'We could not complete the authorization. Please try again.': 'Não foi possível concluir a autorização. Tente novamente.',
  'Enable JavaScript to authorize this application.': 'Ative o JavaScript para autorizar este aplicativo.',
  'This authorization request is invalid or has expired. Return to the application and start the connection again.': 'Esta solicitação de autorização é inválida ou expirou. Volte ao aplicativo e inicie a conexão novamente.',
  'This application could not be found. Return to it and start the connection again.': 'Não foi possível encontrar este aplicativo. Volte a ele e inicie a conexão novamente.',
  'Authorization request': 'Solicitação de autorização',
} as const;

export type AccountMessage = keyof typeof portuguese;

export function text(message: AccountMessage, language: Language, params: Record<string, string> = {}): string {
  const template = language === 'pt-BR' ? portuguese[message] : message;
  return template.replace(/\{(\w+)\}/g, (token, key: string) => params[key] ?? token);
}

export const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]!);
