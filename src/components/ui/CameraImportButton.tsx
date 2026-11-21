import { Camera } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useUIStore } from '../../store/useUIStore';

export default function CameraImportButton({ compact = false, description }: { compact?: boolean; description?: string }) {
  const { t } = useTranslation();
  const label = t('cameraImport.title');
  return (
    <button
      type="button"
      className={`flex shrink-0 items-center gap-2 rounded-md bg-[#c12b2a] text-white font-semibold hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff9e00] ${compact ? 'h-10 w-10 justify-center' : 'min-h-14 w-full justify-start px-4 py-2 text-left'}`}
      onClick={() => useUIStore.getState().setUI({ isCameraImportOpen: true })}
      title={label}
      aria-label={label}
      data-tooltip={compact ? label : undefined}
    >
      <Camera size={compact ? 18 : 20} className={compact ? undefined : 'mr-1 shrink-0'} />
      {!compact && (
        <span>
          <span className="block">{label}</span>
          {description && <span className="block text-xs font-normal">{description}</span>}
        </span>
      )}
    </button>
  );
}
