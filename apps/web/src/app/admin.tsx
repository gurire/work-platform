/**
 * People and teams, for org admins (specs/people-admin.md, DRAFT): add people and invite them
 * to sign in, create teams, and decide who is in which team.
 */
import { useState } from 'react'
import { Banner, Button, Card, EmptyState, IconButton } from '../design/components'
import { X } from 'lucide-react'
import { adminApi, type AdminPerson, type AdminTeam } from './core-api'
import { useAppData, useLoad } from './data'

const ORG_ROLE: Record<string, string> = {
  org_admin: 'Org admin',
  member: 'Member',
  viewer: 'Viewer',
}

const INVITE_NOTE: Record<string, string> = {
  invited: 'An invitation with a temporary password is on its way to their inbox.',
  resent: 'The invitation was sent again.',
  already_active: 'They have already set their password, so there is nothing to send.',
  not_configured:
    'No invitation was sent: this copy runs without email sign-in (development). They can be picked in the dev sign-in.',
  failed: 'They were added, but the invitation could not be sent. Use "Send again" in the list.',
}

export function AdminPage() {
  const { me, refresh } = useAppData()
  const loaded = useLoad(() => adminApi.overview(), 'admin')
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [person, setPerson] = useState({ name: '', email: '', orgRole: 'member' })
  const [team, setTeam] = useState({ key: '', name: '', isPrivate: false })

  if (me && me.orgRole !== 'org_admin') {
    return (
      <div className="mx-page">
        <Card>
          <EmptyState
            title="For org admins"
            text="Only an org admin can add people and teams. Ask one to add you where you need to be."
          />
        </Card>
      </div>
    )
  }

  const act = async (fn: () => Promise<unknown>, done?: string) => {
    setError(null)
    setNote(null)
    try {
      const result = await fn()
      loaded.reload()
      refresh()
      if (done !== undefined) setNote(done)
      return result
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      return undefined
    }
  }
  const people = loaded.data?.people ?? []
  const teams = loaded.data?.teams ?? []

  return (
    <div className="mx-page mx-page-wide">
      <header className="mx-page-head">
        <p className="md-eyebrow">Org admin</p>
        <h1 className="md-h1">People and teams</h1>
        <p className="mx-intro">
          Adding a person also sends their invitation to sign in. People see a team's work once they
          are in the team (or always, when the team is not private).
        </p>
      </header>

      {note ? <Banner title="Done.">{note}</Banner> : null}
      {error ? (
        <p className="md-field-error" role="alert">
          {error}
        </p>
      ) : null}
      {loaded.error ? <p className="md-field-error">{loaded.error}</p> : null}

      <Card>
        <h2 className="mx-h3">People · {people.length}</h2>
        <form
          className="mx-admin-form"
          onSubmit={(e) => {
            e.preventDefault()
            void act(async () => {
              const made = await adminApi.addPerson(
                person.name.trim(),
                person.email.trim(),
                person.orgRole,
              )
              setPerson({ name: '', email: '', orgRole: 'member' })
              setNote(`${person.name.trim()} was added. ${INVITE_NOTE[made.invitation] ?? ''}`)
            })
          }}
        >
          <label className="md-field">
            <span className="md-field-label">Name</span>
            <input
              className="md-input"
              value={person.name}
              maxLength={120}
              onChange={(e) => setPerson({ ...person, name: e.target.value })}
            />
          </label>
          <label className="md-field">
            <span className="md-field-label">Work email</span>
            <input
              className="md-input"
              type="email"
              value={person.email}
              onChange={(e) => setPerson({ ...person, email: e.target.value })}
            />
          </label>
          <label className="md-field">
            <span className="md-field-label">Role in the organisation</span>
            <select
              className="md-select"
              value={person.orgRole}
              onChange={(e) => setPerson({ ...person, orgRole: e.target.value })}
            >
              {Object.entries(ORG_ROLE).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <Button
            kind="primary"
            type="submit"
            disabled={!person.name.trim() || !person.email.trim()}
          >
            Add and invite
          </Button>
        </form>

        <div className="mx-table-wrap">
          <table className="mx-table mx-admin-table">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Email</th>
                <th scope="col">Role</th>
                <th scope="col">Teams</th>
                <th scope="col">Sign-in</th>
              </tr>
            </thead>
            <tbody>
              {people.map((p) => (
                <PersonRow key={p.id} person={p} teams={teams} act={act} onNote={setNote} />
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card>
        <h2 className="mx-h3">Teams · {teams.length}</h2>
        <form
          className="mx-admin-form"
          onSubmit={(e) => {
            e.preventDefault()
            void act(async () => {
              await adminApi.addTeam(team.key.trim(), team.name.trim(), team.isPrivate)
              setTeam({ key: '', name: '', isPrivate: false })
            }, `The team ${team.name.trim()} was created with the usual stages. Its admins can change them in Team settings.`)
          }}
        >
          <label className="md-field">
            <span className="md-field-label">
              Key (2 to 6 letters or digits, starting with a letter)
            </span>
            <input
              className="md-input mx-admin-key"
              value={team.key}
              maxLength={6}
              placeholder="DATA"
              onChange={(e) => setTeam({ ...team, key: e.target.value.toUpperCase() })}
            />
          </label>
          <label className="md-field">
            <span className="md-field-label">Name</span>
            <input
              className="md-input"
              value={team.name}
              maxLength={60}
              onChange={(e) => setTeam({ ...team, name: e.target.value })}
            />
          </label>
          <label className="mx-row">
            <input
              type="checkbox"
              className="md-check"
              checked={team.isPrivate}
              onChange={(e) => setTeam({ ...team, isPrivate: e.target.checked })}
            />
            Private: only its members see its work
          </label>
          <Button
            kind="primary"
            type="submit"
            disabled={!/^[A-Za-z][A-Za-z0-9]{1,5}$/.test(team.key.trim()) || !team.name.trim()}
          >
            Create team
          </Button>
        </form>

        <div className="mx-admin-teams">
          {teams.map((t) => (
            <TeamCard key={t.id} team={t} people={people} act={act} />
          ))}
          {loaded.data && teams.length === 0 ? (
            <EmptyState
              title="No teams yet"
              text="Create the first team above, then add people to it. Items always belong to a team."
            />
          ) : null}
        </div>
      </Card>
    </div>
  )
}

type Act = (fn: () => Promise<unknown>, done?: string) => Promise<unknown>

function PersonRow({
  person,
  teams,
  act,
  onNote,
}: {
  person: AdminPerson
  teams: AdminTeam[]
  act: Act
  onNote: (note: string) => void
}) {
  const teamName = (id: string) => teams.find((t) => t.id === id)?.name ?? id
  return (
    <tr>
      <td>
        <input
          className="md-input mx-admin-name"
          aria-label={`Name of ${person.name}`}
          defaultValue={person.name}
          key={person.name}
          onBlur={(e) => {
            const name = e.currentTarget.value.trim()
            if (name && name !== person.name)
              void act(() => adminApi.editPerson(person.id, { name }))
          }}
        />
      </td>
      <td className="md-meta">{person.email ?? '—'}</td>
      <td>
        <select
          className="md-select mx-select-inline"
          aria-label={`Role of ${person.name}`}
          value={person.orgRole}
          onChange={(e) =>
            void act(() => adminApi.editPerson(person.id, { orgRole: e.target.value }))
          }
        >
          {Object.entries(ORG_ROLE).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </td>
      <td className="md-meta">
        {person.teams.length > 0 ? person.teams.map((t) => teamName(t.teamId)).join(', ') : '—'}
      </td>
      <td>
        {person.signedIn ? (
          <span className="md-meta">Has signed in</span>
        ) : person.email ? (
          <span className="mx-row">
            <span className="md-meta">Not yet</span>
            <Button
              size="s"
              onClick={() =>
                void act(async () => {
                  const { invitation } = await adminApi.invite(person.id)
                  onNote(INVITE_NOTE[invitation] ?? 'Sent.')
                })
              }
            >
              Send again
            </Button>
          </span>
        ) : (
          <span className="md-meta">No email</span>
        )}
      </td>
    </tr>
  )
}

function TeamCard({ team, people, act }: { team: AdminTeam; people: AdminPerson[]; act: Act }) {
  const [adding, setAdding] = useState('')
  const members = people
    .map((p) => ({ person: p, role: p.teams.find((t) => t.teamId === team.id)?.role }))
    .filter((m): m is { person: AdminPerson; role: string } => m.role !== undefined)
  const others = people.filter((p) => !members.some((m) => m.person.id === p.id))
  return (
    <section className="mx-admin-team" aria-label={`Team ${team.name}`}>
      <div className="mx-row">
        <span className="md-strong">{team.name}</span>
        <span className="mx-mono md-meta">{team.key}</span>
        {team.isPrivate ? <span className="md-label">Private</span> : null}
        <span className="md-meta">
          {members.length} {members.length === 1 ? 'member' : 'members'}
        </span>
      </div>
      {members.map(({ person, role }) => (
        <div key={person.id} className="mx-link-row">
          <span className="mx-grow">{person.name}</span>
          <select
            className="md-select mx-select-inline"
            aria-label={`Role of ${person.name} in ${team.name}`}
            value={role}
            onChange={(e) => void act(() => adminApi.setMember(team.id, person.id, e.target.value))}
          >
            <option value="member">Member</option>
            <option value="admin">Team admin</option>
          </select>
          <IconButton
            small
            label={`Remove ${person.name} from ${team.name}`}
            onClick={() => void act(() => adminApi.removeMember(team.id, person.id))}
          >
            <X size={14} />
          </IconButton>
        </div>
      ))}
      {others.length > 0 ? (
        <select
          className="md-select mx-select-inline"
          aria-label={`Add someone to ${team.name}`}
          value={adding}
          onChange={(e) => {
            const id = e.target.value
            setAdding('')
            if (id) void act(() => adminApi.setMember(team.id, id, 'member'))
          }}
        >
          <option value="">Add a member…</option>
          {others.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      ) : null}
    </section>
  )
}
