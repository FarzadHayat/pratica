import type { Ref } from 'react'

const GROUPS: { title: string; rows: [string[], string][] }[] = [
  {
    title: 'Play',
    rows: [
      [['Space'], 'Play or pause'],
      [['←', '→'], 'Back or forward 2 seconds'],
      [['Shift', '←', '→'], 'Back or forward half a second'],
      [[',', '.'], 'One frame back or forward'],
      [['R'], 'Back to loop start'],
    ],
  },
  {
    title: 'Loop',
    rows: [
      [['['], 'Start the loop here'],
      [[']'], 'End the loop here'],
      [['L'], 'Loop on or off'],
      [['\\'], 'Back to the whole clip'],
      [['S'], 'Save the loop as a section'],
      [['N', 'P'], 'Next or previous section'],
    ],
  },
  {
    title: 'Speed and view',
    rows: [
      [['↑', '↓'], 'Faster or slower'],
      [['1'], 'Full speed'],
      [['5', '7'], '50% or 75%'],
      [['M'], 'Mirror'],
      [['C'], 'Camera off, beside, floating'],
      [['Z'], 'Reset zoom'],
      [['T'], 'Sections and notes'],
      [['H'], 'Hide or show controls'],
      [['F'], 'Full screen'],
    ],
  },
]

export function ShortcutsDialog({ ref }: { ref: Ref<HTMLDialogElement> }) {
  return (
    // closedby is newer than the React types; Escape still closes it everywhere.
    <dialog ref={ref} className="sheet keys" aria-labelledby="keys-title" {...({ closedby: 'any' } as object)}>
      <h1 id="keys-title">Keyboard shortcuts</h1>
      <div className="keys-groups">
        {GROUPS.map((group) => (
          <section key={group.title}>
            <h2>{group.title}</h2>
            <dl>
              {group.rows.map(([keys, label]) => (
                <div key={label} className="keys-row">
                  <dt>
                    {keys.map((key) => (
                      <kbd key={key}>{key}</kbd>
                    ))}
                  </dt>
                  <dd>{label}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <p className="keys-note">A foot pedal or bluetooth remote works too: it presses these same keys.</p>
      <form method="dialog">
        <button className="btn" autoFocus>
          Close
        </button>
      </form>
    </dialog>
  )
}
