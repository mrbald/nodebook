import { useRef, useState } from 'react'
import { CommandNotice } from '../CommandControls'
import { ipcMessage } from '../ipcMessage'
import './savePicture.css'

/** Puts the map into a note, or back into the note it was opened from. */
export function KeepMap({ disabled, onKeep, onUpdate }: {
  disabled: boolean
  onKeep: () => void
  /** Says what it did, or throws with the reason it could not. */
  onUpdate?: () => Promise<string>
}): React.JSX.Element {
  const [notice, setNotice] = useState<{ kind: 'result' | 'error'; text: string } | null>(null)
  const busy = useRef(false)
  const update = async (): Promise<void> => {
    if (!onUpdate || busy.current) return
    busy.current = true
    setNotice(null)
    try {
      setNotice({ kind: 'result', text: await onUpdate() })
    } catch (error) {
      setNotice({ kind: 'error', text: ipcMessage(error) })
    } finally {
      busy.current = false
    }
  }
  return (
    <span className="keep-map">
      {onUpdate && <button className="graph-ctl" type="button" disabled={disabled}
        title="Write this arrangement back into the note it was opened from" onClick={() => void update()}>Update kept map</button>}
      <button className="graph-ctl" type="button" disabled={disabled}
        title="Put this map into a note, to open it again later" onClick={onKeep}>Keep this map</button>
      {notice && <CommandNotice kind={notice.kind} onDismiss={() => setNotice(null)}>{notice.text}</CommandNotice>}
    </span>
  )
}
