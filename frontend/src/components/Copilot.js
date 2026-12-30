import { useState, useEffect, useRef } from 'react';
import {
  Bot,
  Send,
  ShieldCheck,
  ShieldAlert,
  Wrench,
  BarChart3,
  Clock,
  RefreshCw,
  ArrowLeft,
  Building2,
  CheckCircle2,
  AlertCircle
} from 'lucide-react';
import { copilotAPI } from '../services/api';
import { useLanguage } from '../i18n/LanguageContext';

function Copilot({ onNavigate }) {
  const { t, lang } = useLanguage();
  const [activeTab, setActiveTab] = useState('chat');
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState('');

  const [profile, setProfile] = useState({
    industry: '',
    description: '',
    operating_hours: '',
    policies: '',
    notes: ''
  });
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState('');
  const [profileError, setProfileError] = useState('');
  const sendingRef = useRef(false);
  const syncingRef = useRef(false);

  const formatCopilotError = (err) => {
    const status = err?.status || err?.response?.status;
    const serverMsg = err?.response?.data?.error || err?.message || '';
    if (status === 429) {
      return serverMsg ? `${t('copilot.rateLimited')} (${serverMsg})` : t('copilot.rateLimited');
    }
    if (status === 503) {
      return serverMsg
        ? `${t('copilot.serviceUnavailable')} (${serverMsg})`
        : t('copilot.serviceUnavailable');
    }
    if (status === 504) {
      return serverMsg ? `${t('copilot.timeout')} (${serverMsg})` : t('copilot.timeout');
    }
    return serverMsg || t('common.error');
  };

  const formatErrorRef = useRef(formatCopilotError);
  formatErrorRef.current = formatCopilotError;

  const formatGuardToken = (category, token) => {
    if (!token) return '';
    const key = `copilot.${category}.${token}`;
    const translated = t(key);
    return translated && translated !== key ? translated : token;
  };

  useEffect(() => {
    const welcomeText = t('copilot.welcome');
    setMessages((prev) => {
      if (prev.length === 0) {
        return [
          {
            id: 'welcome',
            role: 'assistant',
            content: welcomeText
          }
        ];
      }
      let changed = false;
      const next = prev.map((msg) => {
        if (msg.id === 'welcome' && msg.content !== welcomeText) {
          changed = true;
          return { ...msg, content: welcomeText };
        }
        return msg;
      });
      return changed ? next : prev;
    });
  }, [t]);

  useEffect(() => {
    const loadProfile = async () => {
      try {
        setLoadingProfile(true);
        const res = await copilotAPI.getProfile();
        const data = res.data?.data || {};
        setProfile({
          industry: data.industry || '',
          description: data.description || '',
          operating_hours: data.operating_hours || '',
          policies: data.policies || '',
          notes: data.notes || ''
        });
      } catch (err) {
        setProfileError(formatErrorRef.current(err));
      } finally {
        setLoadingProfile(false);
      }
    };
    loadProfile();
  }, []);

  const sendPrompt = async (promptText) => {
    const trimmed = (promptText ?? input).trim().slice(0, 2000);
    if (!trimmed || sendingRef.current) return;

    sendingRef.current = true;
    const userMsg = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: trimmed
    };

    const rawHistory = messages
      .filter((m) => m.id !== 'welcome')
      .slice(-10)
      .map((m) => ({ role: m.role, content: String(m.content || '').slice(0, 2000) }));

    // Keep combined payload (message + history) within ai-service 6000-char ceiling
    const history = [];
    let charBudget = 6000 - trimmed.length;
    for (let i = rawHistory.length - 1; i >= 0; i--) {
      const turn = rawHistory[i];
      if (turn.content.length <= charBudget) {
        history.unshift(turn);
        charBudget -= turn.content.length;
      } else {
        break;
      }
    }

    setMessages((prev) => [...prev, userMsg]);
    if (promptText === undefined) setInput('');
    setSending(true);
    setChatError('');

    try {
      const res = await copilotAPI.chat({
        message: trimmed,
        language: lang,
        history
      });
      const payload = res.data?.data || {};
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: payload.answer || '',
          telemetry: {
            guard: payload.guard_verdict,
            tools: payload.tools_used || [],
            metrics: payload.cited_metrics || [],
            grounded: payload.grounded,
            latencyMs: payload.latency_ms,
            modelUsed: payload.model_used
          }
        }
      ]);
    } catch (err) {
      setChatError(formatCopilotError(err));
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const handleSaveAndSync = async (e) => {
    e.preventDefault();
    if (syncingRef.current) return;

    const trimmedProfile = {
      industry: (profile.industry || '').trim(),
      description: (profile.description || '').trim(),
      operating_hours: (profile.operating_hours || '').trim(),
      policies: (profile.policies || '').trim(),
      notes: (profile.notes || '').trim()
    };

    const hasAnyContent = Object.values(trimmedProfile).some((v) => v.length > 0);
    if (!hasAnyContent) {
      setSyncMessage('');
      setProfileError(t('copilot.emptyProfileError'));
      return;
    }

    syncingRef.current = true;
    setSyncing(true);
    setProfileError('');
    setSyncMessage('');

    try {
      await copilotAPI.saveProfile(trimmedProfile);
      const syncRes = await copilotAPI.syncKnowledge();
      const chunks = syncRes.data?.data?.chunks_indexed ?? 0;
      setSyncMessage(`${t('copilot.syncSuccess')}: ${chunks} ${t('copilot.chunksSuffix')}`);
    } catch (err) {
      setProfileError(formatCopilotError(err));
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  };

  const suggestedPrompts = t('copilot.prompts') || [];

  return (
    <div className="space-y-4 pb-8 animate-fade-in">
      <div className="bg-white rounded-xl shadow-sm p-4 md:p-6 border border-blue-100 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('dashboard')}
              className="p-2 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 transition-colors"
              aria-label={t('common.back')}
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          )}
          <div className="p-2.5 rounded-xl bg-gradient-to-br from-blue-600 to-cyan-600 text-white">
            <Bot className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-lg md:text-2xl font-bold text-gray-800">{t('copilot.title')}</h2>
            <p className="text-xs md:text-sm text-gray-600">{t('copilot.subtitle')}</p>
          </div>
        </div>

        <div className="flex items-center gap-2 bg-slate-100 p-1 rounded-lg">
          <button
            type="button"
            onClick={() => setActiveTab('chat')}
            className={`px-3 py-1.5 rounded-md text-xs md:text-sm font-semibold transition-all ${
              activeTab === 'chat'
                ? 'bg-white text-blue-700 shadow-sm'
                : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            {t('copilot.chatTab')}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('profile')}
            className={`px-3 py-1.5 rounded-md text-xs md:text-sm font-semibold transition-all flex items-center gap-1.5 ${
              activeTab === 'profile'
                ? 'bg-white text-blue-700 shadow-sm'
                : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            <Building2 className="w-4 h-4" />
            <span>{t('copilot.profileTab')}</span>
          </button>
        </div>
      </div>

      {activeTab === 'chat' ? (
        <div className="bg-white rounded-xl shadow-sm border border-blue-100 flex flex-col overflow-hidden">
          {Array.isArray(suggestedPrompts) && suggestedPrompts.length > 0 && (
            <div className="px-4 py-3 bg-slate-50 border-b border-blue-50 flex flex-wrap gap-2">
              {suggestedPrompts.map((p, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => sendPrompt(p)}
                  disabled={sending}
                  className="text-xs bg-white hover:bg-blue-50 text-blue-700 border border-blue-200 rounded-full px-3 py-1.5 transition-colors disabled:opacity-50"
                >
                  {p}
                </button>
              ))}
            </div>
          )}

          <div className="p-4 space-y-4 min-h-[340px] max-h-[520px] overflow-y-auto bg-gradient-to-b from-white to-slate-50">
            {messages.map((msg) => {
              const isUser = msg.role === 'user';
              const tel = msg.telemetry;
              const blocked = tel?.guard?.label === 'INJECTION';

              return (
                <div
                  key={msg.id}
                  className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`min-w-0 max-w-[90%] md:max-w-[78%] rounded-2xl px-4 py-3 text-sm shadow-sm ${
                      isUser
                        ? 'bg-blue-600 text-white'
                        : blocked
                        ? 'bg-red-50 border border-red-200 text-red-900'
                        : 'bg-white border border-gray-200 text-gray-800'
                    }`}
                  >
                    <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] leading-relaxed">
                      {msg.content}
                    </p>

                    {tel && (
                      <div className="mt-3 pt-2.5 border-t border-gray-100 space-y-2 text-xs text-gray-600">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-medium ${
                              blocked
                                ? 'bg-red-100 text-red-800'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {blocked ? (
                              <ShieldAlert className="w-3.5 h-3.5" />
                            ) : (
                              <ShieldCheck className="w-3.5 h-3.5" />
                            )}
                            {t('copilot.guardLabel')}:{' '}
                            {formatGuardToken('guardLabels', tel.guard?.label)}
                            {tel.guard?.layer
                              ? ` (${formatGuardToken('guardLayers', tel.guard.layer)})`
                              : ''}
                          </span>

                          {tel.tools?.length > 0 && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 font-medium">
                              <Wrench className="w-3.5 h-3.5" />
                              {t('copilot.toolsLabel')}:{' '}
                              {tel.tools.map((tool) => tool.name).join(', ')}
                            </span>
                          )}

                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                            <Clock className="w-3.5 h-3.5" />
                            {tel.latencyMs ?? 0} ms
                          </span>

                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full ${
                              tel.grounded
                                ? 'bg-cyan-50 text-cyan-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {tel.grounded ? t('copilot.grounded') : t('copilot.ungrounded')}
                          </span>
                        </div>

                        {tel.metrics?.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 items-center">
                            <BarChart3 className="w-3.5 h-3.5 text-blue-600" />
                            <span className="font-semibold text-gray-700">
                              {t('copilot.metricsLabel')}:
                            </span>
                            {tel.metrics.map((m, i) => (
                              <span
                                key={i}
                                className="bg-slate-100 text-gray-800 px-2 py-0.5 rounded border border-slate-200"
                              >
                                {m.label}: <strong>{m.value}</strong>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {sending && (
              <div className="flex items-center gap-2 text-xs text-blue-700 px-2">
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>{t('copilot.thinking')}</span>
              </div>
            )}
          </div>

          {chatError && (
            <div className="mx-4 mb-2 px-3 py-2 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              <span>{chatError}</span>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendPrompt();
            }}
            className="p-3 md:p-4 bg-white border-t border-gray-200 flex gap-2"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={t('copilot.inputPlaceholder')}
              maxLength={2000}
              className="flex-1 rounded-xl border border-gray-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              className="bg-gradient-to-r from-blue-600 to-cyan-600 hover:from-blue-700 hover:to-cyan-700 text-white font-semibold px-4 py-2.5 rounded-xl flex items-center gap-2 text-sm disabled:opacity-50"
            >
              <Send className="w-4 h-4" />
              <span className="hidden sm:inline">{t('copilot.send')}</span>
            </button>
          </form>
        </div>
      ) : (
        <form
          onSubmit={handleSaveAndSync}
          className="bg-white rounded-xl shadow-sm border border-blue-100 p-4 md:p-6 space-y-4"
        >
          {loadingProfile ? (
            <p className="text-sm text-gray-500">{t('common.loading')}</p>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    {t('copilot.industry')}
                  </label>
                  <input
                    type="text"
                    value={profile.industry}
                    onChange={(e) => setProfile({ ...profile, industry: e.target.value })}
                    placeholder={t('copilot.industryPlaceholder')}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    {t('copilot.hours')}
                  </label>
                  <input
                    type="text"
                    value={profile.operating_hours}
                    onChange={(e) =>
                      setProfile({ ...profile, operating_hours: e.target.value })
                    }
                    placeholder={t('copilot.hoursPlaceholder')}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  {t('copilot.description')}
                </label>
                <textarea
                  rows={3}
                  value={profile.description}
                  onChange={(e) => setProfile({ ...profile, description: e.target.value })}
                  placeholder={t('copilot.descriptionPlaceholder')}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  {t('copilot.policies')}
                </label>
                <textarea
                  rows={2}
                  value={profile.policies}
                  onChange={(e) => setProfile({ ...profile, policies: e.target.value })}
                  placeholder={t('copilot.policiesPlaceholder')}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  {t('copilot.notes')}
                </label>
                <textarea
                  rows={2}
                  value={profile.notes}
                  onChange={(e) => setProfile({ ...profile, notes: e.target.value })}
                  placeholder={t('copilot.notesPlaceholder')}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
              </div>

              {profileError && (
                <div className="px-3 py-2 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4" />
                  <span>{profileError}</span>
                </div>
              )}

              {syncMessage && (
                <div className="px-3 py-2 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{syncMessage}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={syncing}
                className="bg-gradient-to-r from-blue-600 to-cyan-600 hover:from-blue-700 hover:to-cyan-700 text-white font-semibold px-5 py-2.5 rounded-xl flex items-center gap-2 text-sm disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
                <span>{syncing ? t('copilot.syncing') : t('copilot.saveAndSync')}</span>
              </button>
            </>
          )}
        </form>
      )}
    </div>
  );
}

export default Copilot;
