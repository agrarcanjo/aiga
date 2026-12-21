import { useEffect, useState } from "react";
import type {
  ConsentTextResponse,
  MeetingSessionMode,
  MeetingTemplate,
  MeetingTemplateId,
  UserProfile,
} from "@clone-perssua/shared-types";

import { ArrowLeft, ArrowRight, Check, Maximize2, Minimize2 } from "lucide-react";
import "./MeetingWizard.css";

export interface MeetingWizardValues {
  templateId: MeetingTemplateId | "";
  profileId: string;
  objective: string;
  customPrompt: string;
  sessionMode: MeetingSessionMode;
  aliasesText: string;
  questionOnlyMode: boolean;
  useCloud: boolean;
  consent: boolean;
  consentTextVersion: string;
}

interface MeetingWizardProps {
  profiles: UserProfile[];
  values: MeetingWizardValues;
  onChange: (patch: Partial<MeetingWizardValues>) => void;
  captureMode: string;
  preflightStatus: string;
  onStart: () => void;
}

const STEPS = ["template", "context", "mode", "consent"] as const;
type StepId = (typeof STEPS)[number];

const STEP_LABELS: Record<StepId, string> = {
  template: "Modelo",
  context: "Contexto",
  mode: "Modo",
  consent: "Consentimento",
};

export function MeetingWizard({
  profiles,
  values,
  onChange,
  captureMode,
  preflightStatus,
  onStart,
}: MeetingWizardProps): JSX.Element {
  const [step, setStep] = useState<StepId>("template");
  const [furthestStep, setFurthestStep] = useState(0);
  const [templates, setTemplates] = useState<MeetingTemplate[]>([]);
  const [consentText, setConsentText] = useState<ConsentTextResponse | null>(null);

  useEffect(() => {
    void window.desktopApi.listMeetingTemplates().then((r) => setTemplates(r.templates));
    void window.desktopApi.getMeetingConsentText().then((r) => {
      setConsentText(r);
      onChange({ consentTextVersion: r.version });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount only
  }, []);

  function applyTemplate(id: MeetingTemplateId): void {
    const t = templates.find((x) => x.id === id);
    if (!t) return;
    const previous = templates.find(template => template.id === values.templateId);
    const isInterview = id === "interview";
    onChange({
      templateId: id,
      objective: values.objective.trim() && values.objective !== previous?.objective ? values.objective : t.objective,
      customPrompt: values.customPrompt.trim() && values.customPrompt !== previous?.customPrompt ? values.customPrompt : t.customPrompt,
      sessionMode: isInterview ? "active" : values.sessionMode || t.suggestedMode,
    });
  }

  const isInterview = values.templateId === "interview";

  const stepIndex = STEPS.indexOf(step);
  const [editor, setEditor] = useState<"objective" | "customPrompt" | null>(null);
  const hasProfile = profiles.some(profile => profile.id === values.profileId);
  const canContinue = step !== "context" || hasProfile;
  const canStart = Boolean(values.consent && consentText?.text && hasProfile);

  function navigate(index: number) {
    setEditor(null);
    setFurthestStep(current => Math.max(current, index));
    setStep(STEPS[index]);
  }

  function contextField(field: "objective" | "customPrompt", label: string) {
    const enlarged = editor === field;
    return (
      <div className="meeting-field" hidden={editor !== null && !enlarged}>
        <label htmlFor={field}>
          {label}
          {field === "customPrompt" && <small>Opcional</small>}
        </label>
        <textarea
          id={field}
          value={values[field]}
          onChange={event => onChange({ [field]: event.target.value })}
          placeholder={field === "objective" ? "O que deseja alcançar?" : "Ex. Liste decisões e responsáveis"}
          maxLength={field === "objective" ? 4000 : 8000}
          onKeyDown={event => {
            if (event.key === "Escape") setEditor(null);
          }}
        />
        <button
          type="button"
          data-tip={enlarged ? "Restaurar campo" : "Ampliar campo"}
          aria-label={`${enlarged ? "Restaurar" : "Ampliar"} ${label}`}
          aria-expanded={enlarged}
          onClick={() => {
            setEditor(enlarged ? null : field);
            document.getElementById(field)?.focus();
          }}
        >
          {enlarged ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        </button>
      </div>
    );
  }

  return (
    <section className="meeting-wizard" aria-label="Preparar reunião">
      <nav aria-label="Etapas da reunião">
        {STEPS.map((id, index) => (
          <button
            key={id}
            type="button"
            aria-current={id === step ? "step" : undefined}
            disabled={index > furthestStep + 1 || (index > 1 && !hasProfile)}
            onClick={() => navigate(index)}
          >
            <span>{index < stepIndex ? <Check size={13} /> : index + 1}</span>
            {STEP_LABELS[id]}
          </button>
        ))}
      </nav>

      <div key={step} className={`meeting-fields ${step}${editor ? " editing" : ""}`}>
        {step === "template" && (
          <>
            <label htmlFor="meeting-template">Tipo de reunião</label>
            <select
              id="meeting-template"
              value={values.templateId}
              onChange={event => {
                const id = event.target.value as MeetingTemplateId | "";
                if (id) applyTemplate(id);
                else onChange({ templateId: "" });
              }}
            >
              <option value="">Personalizado</option>
              {templates.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
            </select>
            <p>{isInterview
              ? "A entrevista usa o áudio do sistema e o microfone para identificar perguntas e sugerir respostas."
              : values.objective || "Na próxima etapa, escolha o perfil e defina o objetivo da reunião."}</p>
          </>
        )}

        {step === "context" && (
          <>
            <div className="meeting-field" hidden={!!editor}>
              <label htmlFor="meeting-profile">Perfil</label>
              <select
                id="meeting-profile"
                value={values.profileId}
                disabled={!profiles.length}
                onChange={event => onChange({ profileId: event.target.value })}
              >
                {!profiles.length && <option value="">Crie um perfil em Configurações → Reunião</option>}
                {profiles.map(profile => (
                  <option key={profile.id} value={profile.id}>
                    {[profile.name, profile.role].filter(Boolean).join(" · ")}
                  </option>
                ))}
              </select>
            </div>
            {contextField("objective", "Objetivo")}
            {contextField("customPrompt", "Prompt adicional")}
          </>
        )}

        {step === "mode" && (
          <>
            {isInterview ? (
              <p>Modo ativo para detectar perguntas e sugerir respostas durante a entrevista.</p>
            ) : (
              <div className="meeting-field">
                <label htmlFor="meeting-mode">Modo da sessão</label>
                <select
                  id="meeting-mode"
                  value={values.sessionMode}
                  onChange={event => onChange({ sessionMode: event.target.value as MeetingSessionMode })}
                >
                  <option value="passive">Observador (resumo ao encerrar)</option>
                  <option value="active">Ativo (alertas de pergunta)</option>
                  <option value="hybrid">Híbrido (resumo e alertas)</option>
                </select>
              </div>
            )}
            {!isInterview && values.sessionMode !== "passive" && (
              <div className="meeting-field">
                <label htmlFor="meeting-aliases">Apelidos</label>
                <input
                  id="meeting-aliases"
                  type="text"
                  value={values.aliasesText}
                  onChange={event => onChange({ aliasesText: event.target.value })}
                  placeholder="Separe por vírgulas, ex. João, Jota"
                />
              </div>
            )}
            {(isInterview || values.sessionMode !== "passive") && (
              <label>
                <input type="checkbox" checked={values.questionOnlyMode}
                  onChange={event => onChange({ questionOnlyMode: event.target.checked })} />
                Usar apenas heurística para detectar perguntas
              </label>
            )}
            <label>
              <input type="checkbox" checked={values.useCloud}
                onChange={event => onChange({ useCloud: event.target.checked })} />
              Processar na nuvem
            </label>
          </>
        )}

        {step === "consent" && (
          <>
            <p>
              {isInterview || captureMode !== "microphone" ? "Áudio do sistema e microfone" : "Microfone"}
              {" · "}{values.useCloud ? "Processamento na nuvem" : "Processamento local"}
              {preflightStatus && ` · ${preflightStatus}`}
            </p>
            <div className="meeting-notice" tabIndex={0}>
              {consentText?.text || "Carregando aviso legal…"}
            </div>
            <label>
              <input type="checkbox" disabled={!consentText?.text} checked={values.consent}
                onChange={event => onChange({ consent: event.target.checked })} />
              Li e aceito o aviso acima
            </label>
          </>
        )}
      </div>

      <footer>
        {stepIndex > 0 && (
          <button type="button" onClick={() => navigate(stepIndex - 1)}>
            <ArrowLeft size={15} /> Voltar
          </button>
        )}
        {step === "consent" ? (
          <button type="button" className="primary" disabled={!canStart} onClick={onStart}>
            {isInterview ? "Iniciar entrevista" : "Iniciar gravação"}
          </button>
        ) : (
          <button type="button" className="primary" disabled={!canContinue} onClick={() => navigate(stepIndex + 1)}>
            Próximo <ArrowRight size={15} />
          </button>
        )}
      </footer>
    </section>
  );
}
