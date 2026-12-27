import React, { useState, useEffect, useMemo } from 'react';
import api from '../../../api';
import EmailViewerDialog from '../components/EmailViewerDialog';
import EmailAiSearch from '../components/EmailAiSearch';
import { formatDateTimeLong, getLocale, t } from '../../../i18n';

// --- HELPERS: Clean up encoding bugs ---
const decodeHtmlStrings = (htmlString) => {
  if (!htmlString) return '';
  let fixedString = htmlString
    .replace(/\uFFFD/g, ' ') 
    .replace(/â€™/g, "'").replace(/â€\x9d/g, '"').replace(/â€œ/g, '"')   
    .replace(/â€“/g, '–').replace(/â€”/g, '—');  
  return fixedString;
};

// --- Email Card Sub-component ---
const EmailCard = ({ email, onViewFull, aiFlag, onToggleReviewed, reviewBusy }) => {
  const sender = email.sender_email || t('Unknown Sender');
  const snippet = email.snippet || t('No content preview available.');
  const date = email.received_at ? new Date(email.received_at).toLocaleDateString(getLocale()) : t('Unknown Date');
  const cleanSubject = decodeHtmlStrings(email.subject || t('No Subject'));
  const reviewed = Boolean(email.reviewed_at);
  const reviewedTitle = reviewed
    ? email.reviewed_by_name ? t('Reviewed by {reviewed_by_name} on {value}', { reviewed_by_name: email.reviewed_by_name, value: formatDateTimeLong(email.reviewed_at) }) : t('Reviewed on {value}', { value: formatDateTimeLong(email.reviewed_at) })
    : '';

  return (
    <div style={{ ...styles.card, ...(aiFlag && aiFlag.status !== 'dismissed' ? styles.flaggedCard : {}), ...(reviewed ? styles.reviewedCard : {}) }}>
      {aiFlag && aiFlag.status !== 'dismissed' && (
        <div style={styles.flagBadge} title={aiFlag.reason}>
          {aiFlag.status === 'confirmed' ? t('✦ AI flagged · confirmed') : t('✦ AI flagged · to review')}
        </div>
      )}
      <div style={styles.header}>
        <span style={styles.sender}>{sender}</span>
        <span style={styles.date}>{date}</span>
      </div>
      <div style={styles.subject}>{cleanSubject}</div>
      <div style={styles.content}>
        {snippet.length > 150 ? snippet.substring(0, 150) + '...' : snippet}
      </div>
      <div style={styles.actions}>
        <button style={styles.readButton} onClick={() => onViewFull(email)}>{t('View Full Email')}</button>
        {reviewed && <span style={styles.reviewedBadge} title={reviewedTitle}>✓ {reviewedTitle}</span>}
        <button
          style={{ ...(reviewed ? styles.unreviewButton : styles.reviewButton), ...(reviewBusy ? styles.busyButton : {}) }}
          onClick={() => onToggleReviewed(email, !reviewed)}
          disabled={reviewBusy}
        >
          {reviewed ? t('Mark as not reviewed') : t('✓ Mark as reviewed')}
        </button>
      </div>
    </div>
  );
};

// --- Main Manager Component ---
function EmailListManager() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [emails, setEmails] = useState([]);
  const [selectedEmail, setSelectedEmail] = useState(null);
  // Ids of the emails whose review is being saved
  const [reviewBusy, setReviewBusy] = useState(() => new Set());
  // Flags of the AI search open in the review drawer, by email id
  const [aiFlags, setAiFlags] = useState([]);
  const aiFlagsByEmail = useMemo(() => new Map(aiFlags.map((f) => [f.emailId, f])), [aiFlags]);

  // --- STATE CONTROLLED METRICS ---
  const [sortOrder, setSortOrder] = useState('desc'); // 'desc' or 'asc'
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const itemsPerPage = 10;

  // Re-fetch data whenever page or sort selections change
  useEffect(() => {
    const fetchEmails = async () => {
      setLoading(true);
      try {
        const response = await api.get('emails', {
          params: {
            page: currentPage,
            limit: itemsPerPage,
            sort: sortOrder.toUpperCase()
          }
        });
        
        setEmails(response.data.emails);
        setTotalPages(response.data.totalPages);
        setError(null);
      } catch (err) {
        setError(t('Failed to fetch emails. Please check your connection.'));
      } finally {
        setLoading(false);
      }
    };
    
    fetchEmails();
  }, [currentPage, sortOrder]); // <-- Dependency array triggers backend fetches

  const toggleReviewed = async (email, reviewed) => {
    setReviewBusy((prev) => new Set(prev).add(email.id));
    try {
      const { data } = await api.put(`emails/${email.id}/review`, { reviewed });
      const review = { reviewed_at: data.reviewed_at, reviewed_by: data.reviewed_by, reviewed_by_name: data.reviewed_by_name };
      setEmails((prev) => prev.map((e) => (e.id === email.id ? { ...e, ...review } : e)));
    } catch (err) {
      window.alert(err.response?.data?.message || t('Could not update the email. Please try again.'));
    } finally {
      setReviewBusy((prev) => {
        const next = new Set(prev);
        next.delete(email.id);
        return next;
      });
    }
  };

  const toggleSortOrder = () => {
    setSortOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    setCurrentPage(1); // Force reset view step boundaries back to page 1
  };

  if (loading && emails.length === 0) return <div style={styles.container}>{t('Loading your emails...')}</div>;
  if (error) return <div style={styles.container}><p style={styles.errorText}>{error}</p></div>;

  return (
    <div style={styles.container}>
      <div style={styles.titleContainer}>
        <h2 style={styles.titleText}>{t('Your Latest Messages')}</h2>
        <button style={styles.sortButton} onClick={toggleSortOrder}>
          {sortOrder === 'desc' ? t('Sort: 📅 Newest First') : t('Sort: ⏳ Oldest First')}
        </button>
      </div>
      
      <EmailAiSearch onOpenEmail={setSelectedEmail} onFlagsChange={setAiFlags} />

      {emails.length === 0 ? (
        <p>{t('You have no emails to display.')}</p>
      ) : (
        <div style={styles.listContainer}>
          {emails.map((email, index) => (
            <EmailCard
              key={email.id || index}
              email={email}
              onViewFull={setSelectedEmail}
              aiFlag={aiFlagsByEmail.get(email.id)}
              onToggleReviewed={toggleReviewed}
              reviewBusy={reviewBusy.has(email.id)}
            />
          ))}
        </div>
      )}

      {/* --- PAGINATION FOOTER CONTROL --- */}
      {totalPages > 1 && (
        <div style={styles.paginationContainer}>
          <button 
            onClick={() => setCurrentPage(p => Math.max(p - 1, 1))} 
            disabled={currentPage === 1}
            style={{...styles.pageButton, ...(currentPage === 1 ? styles.disabledButton : {})}}
          >
            {t('« Prev')}
          </button>
          
          {Array.from({ length: totalPages }, (_, i) => i + 1).map((pageNumber) => (
            <button
              key={pageNumber}
              onClick={() => setCurrentPage(pageNumber)}
              style={{...styles.pageButton, ...(currentPage === pageNumber ? styles.activePageButton : {})}}
            >
              {pageNumber}
            </button>
          ))}

          <button 
            onClick={() => setCurrentPage(p => Math.min(p + 1, totalPages))} 
            disabled={currentPage === totalPages}
            style={{...styles.pageButton, ...(currentPage === totalPages ? styles.disabledButton : {})}}
          >
            {t('Next »')}
          </button>
        </div>
      )}

      {/* --- EMAIL VIEWER --- */}
      <EmailViewerDialog
        email={selectedEmail ? { ...selectedEmail, subject: decodeHtmlStrings(selectedEmail.subject) } : null}
        onClose={() => setSelectedEmail(null)}
      />
    </div>
  );
}

// ... Use your existing styling map object configuration unmodified below
const styles = {
    // clamp() keeps the spacing small on phones and roomy on desktops (inline styles can't use media queries)
    container: { maxWidth: '800px', margin: 'clamp(4px, 4vw, 40px) auto', padding: 'clamp(0px, 2vw, 20px)', fontFamily: 'Arial, sans-serif' },
    titleContainer: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', borderBottom: '2px solid var(--app-divider)', paddingBottom: '10px', marginBottom: '20px' },
    titleText: { margin: 0, padding: 0 },
    sortButton: { backgroundColor: 'var(--app-subtle)', color: 'var(--app-text)', border: '1px solid var(--app-divider)', padding: '8px 14px', borderRadius: '5px', cursor: 'pointer', fontWeight: 'bold' },
    listContainer: { display: 'flex', flexDirection: 'column', gap: '15px', marginBottom: '30px' },
    flaggedCard: { borderColor: 'var(--app-primary)', boxShadow: '0 0 0 1px var(--app-primary)' },
    flagBadge: { display: 'inline-block', fontSize: '0.75em', fontWeight: 'bold', color: 'var(--app-primary-contrast)', backgroundColor: 'var(--app-primary)', borderRadius: '10px', padding: '2px 10px', marginBottom: '8px' },
    card: { border: '1px solid var(--app-divider)', borderRadius: '8px', padding: 'clamp(12px, 3vw, 20px)', overflowWrap: 'anywhere', boxShadow: '0 2px 4px rgba(0,0,0,0.05)', backgroundColor: 'var(--app-paper)' },
    header: { display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '4px 12px', borderBottom: '1px dashed var(--app-divider)', paddingBottom: '10px', marginBottom: '10px' },
    sender: { fontWeight: 'bold', color: 'var(--app-text)' },
    date: { fontSize: '0.85em', color: 'var(--app-text-secondary)' },
    subject: { fontSize: '1.1em', fontWeight: 'bold', marginBottom: '10px', color: 'var(--app-primary)' },
    content: { fontSize: '0.95em', color: 'var(--app-text-secondary)', marginBottom: '15px', lineHeight: '1.4' },
    actions: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '10px' },
    reviewButton: { marginLeft: 'auto', backgroundColor: 'transparent', color: 'var(--app-primary)', border: '1px solid var(--app-primary)', padding: '7px 14px', borderRadius: '5px', cursor: 'pointer', whiteSpace: 'nowrap' },
    unreviewButton: { marginLeft: 'auto', backgroundColor: 'transparent', color: 'var(--app-text-secondary)', border: '1px solid var(--app-divider)', padding: '7px 14px', borderRadius: '5px', cursor: 'pointer', whiteSpace: 'nowrap' },
    busyButton: { opacity: 0.6, cursor: 'wait' },
    reviewedBadge: { fontSize: '0.85em', fontWeight: 'bold', color: '#22c55e' },
    reviewedCard: { opacity: 0.85 },
    readButton: { backgroundColor: 'var(--app-primary)', color: 'var(--app-primary-contrast)', border: 'none', padding: '8px 15px', borderRadius: '5px', cursor: 'pointer' },
    errorText: { color: 'red', fontSize: '1.1em' },
    paginationContainer: { display: 'flex', justifyContent: 'center', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginTop: '20px' },
    pageButton: { padding: '8px 14px', border: '1px solid var(--app-divider)', borderRadius: '4px', backgroundColor: 'var(--app-paper)', color: 'var(--app-primary)', cursor: 'pointer', fontWeight: '500' },
    activePageButton: { backgroundColor: 'var(--app-primary)', color: 'var(--app-primary-contrast)', borderColor: 'var(--app-primary)' },
    disabledButton: { color: 'var(--app-text-secondary)', borderColor: 'var(--app-divider)', backgroundColor: 'var(--app-subtle)', opacity: 0.6, cursor: 'not-allowed' }
};

export default EmailListManager;