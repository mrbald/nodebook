/** Three ready-made ways to read a document. They are fixed strings, so a lens
 *  is reproducible: the same words reach the model every time, and a run's
 *  `meta.json` records which reading it was. The field stays editable — these
 *  are a starting point, not a menu. */
export const FOCUS_LENSES = [
  {
    id: 'arguments', label: 'Arguments',
    value:
      'the arguments the author makes, the evidence given for each, and the objections answered'
  },
  { id: 'timeline', label: 'Timeline', value: 'what happens, in order: events, dates, and what led to what' },
  {
    id: 'people', label: 'People',
    value: 'the people, places and organisations named, and how they are connected'
  }
] as const

export type DistillFocusPreset = typeof FOCUS_LENSES[number]['id']
