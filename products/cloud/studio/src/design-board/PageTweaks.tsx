import { Button } from 'open-design-ui/button';
import { useEffect, useRef, useState } from 'react';
import { tweakLabel, type PageTweak } from './page-tweaks';
import styles from './DesignBoard.module.css';

/** Dragging through colours or along a slider is one change, not a hundred. */
const SETTLE_MS = 350;

function Tweak({ tweak, disabled, onChange }: {
  tweak: PageTweak;
  disabled: boolean;
  onChange: (value: PageTweak['value']) => void;
}) {
  const [draft, setDraft] = useState(tweak.value);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const changeRef = useRef(onChange);
  changeRef.current = onChange;
  useEffect(() => { setDraft(tweak.value); }, [tweak.value]);
  useEffect(() => () => clearTimeout(timerRef.current), []);
  const later = (value: PageTweak['value']) => {
    setDraft(value);
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => changeRef.current(value), SETTLE_MS);
  };
  const label = tweakLabel(tweak.name);
  const range = {
    ...(tweak.min === undefined ? {} : { min: tweak.min }),
    ...(tweak.max === undefined ? {} : { max: tweak.max }),
    ...(tweak.step === undefined ? {} : { step: tweak.step }),
  };
  const control = () => {
    switch (tweak.editor) {
      case 'boolean':
        return <input type="checkbox" checked={draft === true} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />;
      case 'enum':
        return (
          <select value={String(draft)} disabled={disabled} onChange={(event) => onChange(tweak.options.find((option) => String(option) === event.target.value) ?? event.target.value)}>
            {tweak.options.map((option) => <option key={option} value={String(option)}>{option}</option>)}
          </select>
        );
      case 'number':
      case 'range':
        return (
          <>
            <input
              type={tweak.editor}
              {...range}
              value={Number(draft)}
              disabled={disabled}
              onChange={(event) => { if (Number.isFinite(event.target.valueAsNumber)) later(event.target.valueAsNumber); }}
            />
            {tweak.editor === 'range' ? <output>{Number(draft)}</output> : null}
          </>
        );
      case 'color':
        return <input type="color" value={/^#[0-9a-f]{6}$/i.test(String(draft)) ? String(draft) : '#000000'} disabled={disabled} onChange={(event) => later(event.target.value)} />;
      default:
        return <input type="text" dir="auto" value={String(draft)} disabled={disabled} onChange={(event) => later(event.target.value)} />;
    }
  };
  return (
    <div className={styles.tweak}>
      <label><span>{label}</span>{control()}</label>
      {tweak.editor === 'color' && tweak.options.length > 0 ? (
        <span className={styles.swatches}>
          {tweak.options.map((option) => (
            <Button variant="plain"
              key={option}
              type="button"
              aria-label={`${label} ${option}`}
              aria-pressed={String(option).toLowerCase() === String(tweak.value).toLowerCase()}
              disabled={disabled}
              style={{ background: String(option) }}
              onClick={() => onChange(option)}
            />
          ))}
        </span>
      ) : null}
    </div>
  );
}

/** The controls a component page offers for itself. */
export function PageTweaks({ title, tweaks, disabled, onChange }: {
  title: string;
  tweaks: readonly PageTweak[];
  disabled: boolean;
  onChange: (name: string, value: PageTweak['value']) => void;
}) {
  return (
    <section className={styles.tweaks} aria-label={title} data-testid="board-tweaks">
      <strong>{title}</strong>
      {tweaks.map((tweak) => (
        <Tweak key={tweak.name} tweak={tweak} disabled={disabled} onChange={(value) => onChange(tweak.name, value)} />
      ))}
    </section>
  );
}
