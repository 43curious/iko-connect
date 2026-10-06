import { useState } from 'react';
import { Button } from '../ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';

const EMOJIS = ['🎚️', '🎛️', '🎙️', '🎧', '🔊', '📺', '🎥', '📹', '💻', '🖥️', '⌨️', '📡', '🌐', '🔌', '🔋', '⚡', '💡', '📦', '🗄️', '🔀', '🎵', '🎬', '📻', '🛰️'];

export default function EmojiPicker({ value, onChange }: { value?: string; onChange: (emoji: string) => void }) {
  const [open, setOpen] = useState(false);
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild><Button className="emoji-picker-trigger" variant="outline" type="button"><span aria-hidden="true">{value || '＋'}</span>{value ? 'Change icon' : 'Choose icon'}</Button></PopoverTrigger>
    <PopoverContent className="emoji-picker-popover" aria-label="Choose component emoji" align="start">
      <div className="emoji-grid">{EMOJIS.map(emoji => <Button variant="ghost" size="icon-sm" type="button" key={emoji} className={value === emoji ? 'active' : ''} aria-label={`Use ${emoji}`} aria-pressed={value === emoji} onClick={() => { onChange(emoji); setOpen(false); }}>{emoji}</Button>)}</div>
      {value && <Button variant="ghost" className="emoji-clear" type="button" onClick={() => { onChange(''); setOpen(false); }}>Remove icon</Button>}
    </PopoverContent>
  </Popover>;
}
