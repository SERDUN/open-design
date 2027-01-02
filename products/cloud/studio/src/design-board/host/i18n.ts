import { useI18n } from '../../i18n/I18n';

/** Board texts are their English source, as everywhere in Studio. */
export function useT() {
  return useI18n().t;
}
