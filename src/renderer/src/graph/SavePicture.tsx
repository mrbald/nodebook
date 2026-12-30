import { useRef, useState } from 'react'
import { CommandNotice } from '../CommandControls'
import { ipcMessage } from '../ipcMessage'
import type { Picture } from './picture'
import { pngBytes } from './pictureDom'
import './savePicture.css'

/**
 * Saves the map as it was when the button was pressed. Its message lies over the
 * map, because one that took up room would move the map the reader is keeping.
 */
export function SavePicture({ name, draw, disabled, className = 'graph-ctl' }: {
  /** Offered as the file name. */
  name: string
  draw: () => Picture
  disabled?: boolean
  className?: string
}): React.JSX.Element {
  const [notice, setNotice] = useState<{ kind: 'result' | 'error'; text: string } | null>(null)
  const busy = useRef(false)

  const save = async (): Promise<void> => {
    if (busy.current) return
    busy.current = true
    setNotice(null)
    try {
      const picture = draw()
      const target = await window.nodebook.choosePicture(name)
      if (!target) return
      if (target.format === 'svg') {
        await window.nodebook.writePicture(target.token, picture.svg)
        return
      }
      const { bytes, scale } = await pngBytes(picture)
      await window.nodebook.writePicture(target.token, bytes)
      if (scale < 2) {
        setNotice({ kind: 'result', text: 'This map is too large for a full-size PNG, so the picture is smaller than usual. Save it as an SVG to keep every detail.' })
      }
    } catch (error) {
      setNotice({ kind: 'error', text: `Could not save the picture. ${ipcMessage(error)}` })
    } finally {
      busy.current = false
    }
  }

  return (
    <span className="save-picture">
      <button className={className} type="button" disabled={disabled} onClick={() => void save()}>Save picture…</button>
      {notice && (
        <CommandNotice kind={notice.kind} onDismiss={() => setNotice(null)}>{notice.text}</CommandNotice>
      )}
    </span>
  )
}
