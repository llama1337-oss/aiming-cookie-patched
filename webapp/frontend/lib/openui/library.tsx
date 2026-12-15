"use client";

/**
 * Coach restricted OpenUI component library (ARCHITECTURE §5.3 first-cut allowlist).
 *
 * Strategy: use react-ui's official `openuiLibrary` as the base, use `extend()` to remove every
 * component outside the allowlist (Image/ImageGallery/Form/Input/Query/Mutation/Table/...),
 * then override three components that need safety adaptation:
 * - TextContent / Callout: internal Markdown rendering is replaced with frontend restricted rich-text
 *   (reusing `lib/rich-text` parsing and `CoachMessageText` restricted rendering),
 *   introducing no image, arbitrary external link, or HTML channel;
 * - Button: the action slot is narrowed to accept only @ToAssistant, and disabled by generation/render state.
 *
 * library_id + library_version are the single source for the runtime Renderer and prompt generation;
 * values must match the frozen values in sidecar `src/presentation/types.ts`.
 */

import { ACTION_STEPS, defineComponent, steps, useIsStreaming, useTriggerAction, type ActionPlan } from "@openuidev/react-lang";
import { Button as OpenUIButton } from "@openuidev/react-ui/Button";
import { openuiLibrary } from "@openuidev/react-ui/genui-lib";
import { createContext, useContext, type CSSProperties, type ReactNode } from "react";
import { z } from "zod/v4";

import { CoachMessageText } from "@/components/task7/CoachMessageText";
import {
  COACH_OPENUI_LIBRARY_ID,
  COACH_OPENUI_LIBRARY_VERSION,
  isCoachUiActionMessage,
} from "./presentation";

/**
 * Blocklist (contract §5.3; 1102 flipped from an allowlist to a blocklist model).
 *
 * Principle: all components of the base library (@openuidev/react-ui genui-lib) are allowed by default —
 * the full chart family (pie/scatter/area/radar/horizontal bar/donut/stacked), tables, tabs, accordions,
 * steppers, tags, lists, the card family, the Image trio, form inputs, Modal, etc. are all available;
 * safe components added upstream take effect automatically, no per-component approval.
 *
 * The only blocked one = MarkDownRenderer: it renders arbitrary HTML/scripts, while this app's CSP does not restrict
 * script-src and the webview holds the Tauri IPC bridge (file/desktop tokens), so injected scripts amount to
 * app takeover. All text goes through the RestrictedTextContent/RestrictedCallout sanitizer
 * (CoachMessageText restricted node tree). The action layer has a double gate: RestrictedButton/
 * RestrictedIconButton only allow @ToAssistant, and the host onAction only accepts
 * continue_conversation; Query/Mutation statements are rejected by deriveOpenUIRenderState's
 * hasForbiddenCalls.
 */
export const OPENUI_BLOCKLIST = ["MarkDownRenderer"] as const;

export type OpenUIBlockedComponent = (typeof OPENUI_BLOCKLIST)[number];

/**
 * @ToAssistant button availability gate: off by default. Set to true only when the presentation component is at
 * generation_status=completed and the local render state is ready.
 */
export const CoachOpenUIActionsEnabledContext = createContext(false);

const BODY_SIZE_VARS: Record<string, string> = {
  small: "--openui-text-body-sm",
  default: "--openui-text-body-default",
  large: "--openui-text-body-lg",
  "small-heavy": "--openui-text-body-sm-heavy",
  "large-heavy": "--openui-text-body-lg-heavy",
};

const baseTextContent = openuiLibrary.components["TextContent"]!;
const baseCallout = openuiLibrary.components["Callout"]!;

/**
 * Restricted TextContent: typography sizes follow the OpenUI contract; body text goes through CoachMessageText's
 * restricted node tree (GFM tables/lists/bold/blockquotes/@time), never through MarkDownRenderer.
 */
const RestrictedTextContent = defineComponent({
  name: "TextContent",
  props: baseTextContent.props,
  description:
    "Text block rendered with the host's restricted rich text (bold, lists, tables, blockquotes). No images, raw HTML, or arbitrary links. Optional size: small | default | large | small-heavy | large-heavy.",
  component: ({ props }) => {
    const size = typeof props.size === "string" ? props.size : "default";
    const varName = BODY_SIZE_VARS[size] ?? BODY_SIZE_VARS["default"]!;
    const style =
      size === "default"
        ? undefined
        : ({
            "--openui-text-body-default": `var(${varName})`,
            "--openui-text-body-default-letter-spacing": `var(${varName}-letter-spacing)`,
          } as CSSProperties);
    return (
      <div className="openui-text-content" style={style}>
        <CoachMessageText text={props.text == null ? "" : String(props.text)} />
      </div>
    );
  },
});

const CALLOUT_VARIANTS: Record<string, string> = {
  info: "info",
  warning: "warning",
  success: "success",
  error: "warning",
  neutral: "neutral",
};

/**
 * Restricted Callout: title stays plain text; description uses restricted rich-text rendering,
 * no longer calling react-ui's MarkDownRenderer (no arbitrary links/images/HTML).
 */
const RestrictedCallout = defineComponent({
  name: "Callout",
  props: baseCallout.props,
  description:
    "Callout banner. variant: info | warning | error | success | neutral. Description uses restricted rich text (no images or arbitrary links).",
  component: ({ props }) => {
    const variant = CALLOUT_VARIANTS[String(props.variant ?? "")] ?? "info";
    return (
      <div className={`openui-callout openui-callout-${variant}`}>
        {props.title ? (
          <span className="openui-callout-title">{String(props.title)}</span>
        ) : null}
        <div className="openui-callout-description">
          <CoachMessageText text={props.description == null ? "" : String(props.description)} />
        </div>
      </div>
    );
  },
});

/**
 * First-cut action slot: only @ToAssistant (a single action step) is allowed. @OpenUrl / Action([...])
 * are rejected as type mismatches at parse time and never reach the runtime.
 */
const RestrictedButtonSchema = z.object({
  label: z.string(),
  action: steps.ToAssistant.ref.optional(),
  variant: z.enum(["primary", "secondary", "tertiary"]).optional(),
  type: z.enum(["normal", "destructive"]).optional(),
  size: z.enum(["extra-small", "small", "medium", "large"]).optional(),
});

const VARIANT_MAP: Record<string, "primary" | "secondary" | "tertiary"> = {
  primary: "primary",
  secondary: "secondary",
  ghost: "tertiary",
  tertiary: "tertiary",
};

/**
 * Restricted Button: @ToAssistant gesture = a user click starts a new turn. The button is disabled while
 * streaming, degraded, or interrupted (gate defaults to false); history replay never auto-triggers clicks.
 */
const RestrictedButton = defineComponent({
  name: "Button",
  props: RestrictedButtonSchema,
  description:
    "Clickable button. action may only be @ToAssistant(message); the click starts a new assistant turn after user gesture. Buttons without an action send their label.",
  component: ({ props }) => {
    const triggerAction = useTriggerAction();
    const isStreaming = useIsStreaming();
    const actionsEnabled = useContext(CoachOpenUIActionsEnabledContext);
    const label = props.label == null ? "" : String(props.label);
    // Even if the model bypasses the schema and writes @OpenUrl/@Run, only @ToAssistant is allowed:
    // buttons with non-allowlisted actions are disabled outright; clicks never reach onAction.
    const plan = props.action as ActionPlan | undefined;
    const actionAllowed =
      !plan?.steps ||
      (plan.steps.length === 1 && plan.steps[0]?.type === ACTION_STEPS.ToAssistant);
    const actionMessage = plan?.steps?.[0]?.type === ACTION_STEPS.ToAssistant
      ? plan.steps[0].message : label;
    const disabled = isStreaming || !actionsEnabled || !actionAllowed || !isCoachUiActionMessage(actionMessage);
    return (
      <OpenUIButton
        buttonType={(props.type as "normal" | "destructive") || "normal"}
        disabled={disabled}
        onClick={() => {
          if (disabled) return;
          triggerAction(label, undefined, props.action as ActionPlan | undefined);
        }}
        size={(props.size as "extra-small" | "small" | "medium" | "large") || "medium"}
        variant={VARIANT_MAP[String(props.variant ?? "")] ?? "primary"}
      >
        {label}
      </OpenUIButton>
    );
  },
});

/**
 * Restricted IconButton: same action gate as RestrictedButton. The base IconButton's action surface
 * is unrestricted, so it enters the library as an override — it renders the base component itself but strips
 * any non-@ToAssistant action (once stripped, the base renders an action-less button; clicks do nothing). The host onAction
 * only accepts continue_conversation, which is the second gate.
 */
const baseIconButton = openuiLibrary.components["IconButton"]!;
const BaseIconButton = baseIconButton.component as unknown as (
  renderProps: unknown,
) => ReactNode;
const RestrictedIconButton = defineComponent({
  name: "IconButton",
  props: baseIconButton.props,
  description:
    "Icon-only clickable button. action may only be @ToAssistant(message); the click starts a new assistant turn after user gesture. Buttons without an action do nothing.",
  component: (renderProps) => {
    const plan = renderProps.props.action as unknown as ActionPlan | undefined;
    const actionAllowed =
      !plan?.steps ||
      (plan.steps.length === 1 && plan.steps[0]?.type === ACTION_STEPS.ToAssistant);
    if (actionAllowed) return BaseIconButton(renderProps);
    return BaseIconButton({
      ...renderProps,
      props: { ...renderProps.props, action: undefined },
    });
  },
});

/** The only removal = MarkDownRenderer (arbitrary HTML/scripts); everything else is allowed. */
const restrictedBase = openuiLibrary.extend({
  components: {
    remove: [...OPENUI_BLOCKLIST],
    override: [RestrictedTextContent, RestrictedCallout, RestrictedButton, RestrictedIconButton],
  },
});

/**
 * coach library = all base library components (blocklist model, only MarkDownRenderer removed) +
 * four restricted overrides (TextContent/Callout go through the sanitizer, Button/IconButton only allow
 * @ToAssistant). Groups follow the base library's own groups; the base root is already Stack, and the id
 * falls back to the constant COACH_OPENUI_LIBRARY_ID (skill-reference falls back when spec.id is empty).
 */
export const coachOpenUILibrary = restrictedBase;

/** Library identity shared by runtime and prompts (exported read-only constants so callers do not each hardcode it). */
export const OPENUI_LIBRARY_ID = COACH_OPENUI_LIBRARY_ID;
export const OPENUI_LIBRARY_VERSION = COACH_OPENUI_LIBRARY_VERSION;
