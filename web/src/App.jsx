import { useEffect, useState } from 'react';
import { api, onSignedOut } from './api.js';
import Dashboard from './Dashboard.jsx';
import LeadList from './LeadList.jsx';
import LeadDetail from './LeadDetail.jsx';
import EnquiryForm from './EnquiryForm.jsx';
import LoginForm from './LoginForm.jsx';

export default function App() {
  // undefined while checking for a session, null when signed out.
  const [user, setUser] = useState(undefined);
  const [page, setPage] = useState({ name: 'dashboard' });
  const [error, setError] = useState('');

  useEffect(() => {
    onSignedOut(() => setUser(null));
    api('/me').then(setUser).catch(() => setUser(null));
  }, []);

  function signedIn(newUser) {
    setPage({ name: 'dashboard' });
    setUser(newUser);
  }

  async function signOut() {
    setError('');
    try {
      await api('/logout', { method: 'POST' });
      setPage({ name: 'dashboard' });
      setUser(null);
    } catch (e) {
      setError(`Could not sign out: ${e.message}`);
    }
  }

  return (
    <div className="shell">
      <header>
        <strong>Lead Desk</strong>
        <nav>
          <button onClick={() => setPage({ name: 'dashboard' })}>{user ? 'Dashboard' : 'Sign in'}</button>
          {user && <button onClick={() => setPage({ name: 'leads' })}>Leads</button>}
          <button onClick={() => setPage({ name: 'form' })}>Enquiry form</button>
        </nav>
        {user && (
          <span>
            {user.name} ({user.role}, {user.team}) <button onClick={signOut}>Sign out</button>
          </span>
        )}
        {error && <span className="error">{error}</span>}
      </header>
      <main>
        {page.name === 'form' && <EnquiryForm />}
        {page.name !== 'form' && user === undefined && <p>Loading...</p>}
        {page.name !== 'form' && user === null && <LoginForm onSignedIn={signedIn} />}
        {user && page.name === 'dashboard' && <Dashboard isAdmin={user.role === 'admin'} />}
        {user && page.name === 'leads' && <LeadList onOpen={(id) => setPage({ name: 'lead', id })} />}
        {user && page.name === 'lead' && <LeadDetail id={page.id} onBack={() => setPage({ name: 'leads' })} />}
      </main>
    </div>
  );
}
