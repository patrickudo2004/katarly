import React, { useState, useMemo, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation } from 'convex/react';
import { api } from '../../convex/_generated/api';
import {
  Church,
  Heart,
  ShieldCheck,
  MapPin,
  CheckCircle2,
  ArrowRight,
  ChevronLeft,
  Sparkles,
  Loader2,
  Search,
  Send,
  Users,
} from 'lucide-react';
import { ThemeToggle } from '../components/ThemeToggle';
import { AvailabilityMatrix } from '../components/AvailabilityMatrix';
import styles from './PublicVolunteerPortal.module.css';

const SUGGESTED_SKILLS = [
  'Hospitality & Ushering',
  'Worship & Vocals',
  'Sound & Media / AV',
  'Children & Youth',
  'Administration',
  'Prayer & Pastoral Care',
  'First Aid Trained',
  'Setup & Logistics',
  'Photography / Video',
  'Languages / Translation',
];

export const PublicVolunteerPortal: React.FC = () => {
  const { slug } = useParams<{ slug?: string }>();
  const navigate = useNavigate();
  const formSectionRef = useRef<HTMLDivElement>(null);

  const publicChurches = useQuery(api.volunteerApplications.getPublicChurches, slug ? 'skip' : {});
  const churchPortal = useQuery(
    api.volunteerApplications.getPublicChurchPortal,
    slug ? { slug } : 'skip'
  );
  const submitApplication = useMutation(api.volunteerApplications.submitApplication);

  const [churchSearch, setChurchSearch] = useState('');
  const [selectedDeptId, setSelectedDeptId] = useState<string>('');
  const [selectedSubunitId, setSelectedSubunitId] = useState<string>('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [selectedSkills, setSelectedSkills] = useState<string[]>([]);
  const [availability, setAvailability] = useState<Record<string, boolean>>({});
  const [note, setNote] = useState('');
  const [gdprConsent, setGdprConsent] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<{
    referenceCode: string;
    churchName: string;
    departmentName: string;
  } | null>(null);

  const filteredChurches = useMemo(() => {
    if (!publicChurches) return [];
    const q = churchSearch.trim().toLowerCase();
    if (!q) return publicChurches;
    return publicChurches.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.address || '').toLowerCase().includes(q) ||
        c.slug.toLowerCase().includes(q)
    );
  }, [publicChurches, churchSearch]);

  const toggleSkill = (skill: string) => {
    setSelectedSkills((prev) =>
      prev.includes(skill) ? prev.filter((s) => s !== skill) : [...prev, skill]
    );
  };

  const handleChooseMinistry = (deptId: string) => {
    setSelectedDeptId(deptId);
    setSelectedSubunitId('');
    formSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!slug) return;
    setError(null);
    setIsSubmitting(true);

    try {
      const res = await submitApplication({
        churchSlug: slug,
        ...(selectedDeptId ? { departmentId: selectedDeptId as any } : {}),
        ...(selectedSubunitId ? { subunitId: selectedSubunitId as any } : {}),
        name,
        email,
        ...(phone.trim() ? { phone: phone.trim() } : {}),
        ...(selectedSkills.length > 0 ? { skills: selectedSkills } : {}),
        ...(Object.keys(availability).length > 0 ? { availability } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
        gdprConsent,
      });

      setConfirmation({
        referenceCode: res.referenceCode,
        churchName: res.churchName,
        departmentName: res.departmentName,
      });
    } catch (err: any) {
      setError(err?.data || err?.message || 'Unable to submit your application. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // ─── VIEW 1: CHURCH DIRECTORY (/volunteer) ────────────────────────────────
  if (!slug) {
    return (
      <div className={styles.page}>
        <header className={styles.topBar}>
          <div className={styles.brand} onClick={() => navigate('/')}>
            <span className={styles.brandMark}>Katarly</span>
            <span className={styles.brandTag}>Volunteer Portal</span>
          </div>
          <div className={styles.topActions}>
            <ThemeToggle />
            <button type="button" onClick={() => navigate('/login')} className={styles.signInBtn}>
              Member Sign In
            </button>
          </div>
        </header>

        <main className={styles.directoryMain}>
          <section className={styles.hero}>
            <div className={styles.heroPill}>
              <Heart size={14} /> Serve in the House of God
            </div>
            <h1>Find Your Sanctuary &amp; Join a Ministry Team</h1>
            <p>
              Browse open service opportunities, share your availability rhythm, and connect directly with ministry leaders—no account required to apply.
            </p>
            <div className={styles.searchWrap}>
              <Search size={18} className={styles.searchIcon} />
              <input
                type="text"
                placeholder="Search by church name, city, or sanctuary..."
                value={churchSearch}
                onChange={(e) => setChurchSearch(e.target.value)}
                className={styles.searchInput}
              />
            </div>
          </section>

          {publicChurches === undefined ? (
            <div className={styles.centerBox}>
              <Loader2 className="animate-spin" size={32} style={{ color: 'var(--accent)' }} />
              <p>Loading sanctuaries...</p>
            </div>
          ) : filteredChurches.length === 0 ? (
            <div className={styles.emptyCard}>
              <Church size={36} />
              <h3>No matching churches found</h3>
              <p>
                Ask your church administrator for their direct Katarly volunteer link (e.g. <code>/volunteer/your-church</code>).
              </p>
            </div>
          ) : (
            <div className={styles.churchGrid}>
              {filteredChurches.map((c) => (
                <div
                  key={c._id}
                  className={styles.churchCard}
                  onClick={() => navigate(`/volunteer/${c.slug}`)}
                >
                  <div className={styles.churchCardTop}>
                    <div className={styles.churchLogo}>
                      {c.logoUrl ? (
                        <img src={c.logoUrl} alt={c.name} />
                      ) : (
                        <Church size={26} style={{ color: c.accentColor }} />
                      )}
                    </div>
                    <span className={styles.deptCountPill}>
                      <Users size={12} /> {c.openDepartmentCount} open{' '}
                      {c.openDepartmentCount === 1 ? 'ministry' : 'ministries'}
                    </span>
                  </div>

                  <h3>{c.name}</h3>
                  {c.address && (
                    <p className={styles.churchAddress}>
                      <MapPin size={14} /> {c.address}
                    </p>
                  )}
                  <p className={styles.churchWelcome}>{c.recruitmentWelcomeMessage}</p>

                  <button type="button" className={styles.churchCta}>
                    Explore Ministries <ArrowRight size={16} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </main>
      </div>
    );
  }

  // ─── VIEW 2: SPECIFIC CHURCH PORTAL (/volunteer/:slug) ────────────────────
  if (churchPortal === undefined) {
    return (
      <div className={styles.page}>
        <div className={styles.centerBox} style={{ minHeight: '70vh' }}>
          <Loader2 className="animate-spin" size={36} style={{ color: 'var(--accent)' }} />
          <p>Loading ministry opportunities...</p>
        </div>
      </div>
    );
  }

  if (churchPortal === null) {
    return (
      <div className={styles.page}>
        <header className={styles.topBar}>
          <button type="button" className={styles.backLink} onClick={() => navigate('/volunteer')}>
            <ChevronLeft size={18} /> All Churches
          </button>
          <ThemeToggle />
        </header>
        <div className={styles.emptyCard} style={{ margin: '4rem auto', maxWidth: '520px' }}>
          <Church size={40} />
          <h2>Sanctuary Not Found</h2>
          <p>We couldn't find a volunteer portal matching "{slug}". Double-check the link or browse participating churches.</p>
          <button type="button" className={styles.primaryBtn} onClick={() => navigate('/volunteer')}>
            Browse Church Directory
          </button>
        </div>
      </div>
    );
  }

  if (churchPortal.closed || !churchPortal.church) {
    return (
      <div className={styles.page}>
        <header className={styles.topBar}>
          <button type="button" className={styles.backLink} onClick={() => navigate('/volunteer')}>
            <ChevronLeft size={18} /> All Churches
          </button>
          <ThemeToggle />
        </header>
        <div className={styles.emptyCard} style={{ margin: '4rem auto', maxWidth: '520px' }}>
          <Church size={40} />
          <h2>Volunteer Sign-Up Paused</h2>
          <p>
            Public volunteer applications for <strong>{churchPortal.churchName}</strong> are temporarily closed. Please speak with a department leader in person on Sunday.
          </p>
        </div>
      </div>
    );
  }

  const { church, departments } = churchPortal;
  const activeDept = departments.find((d) => d._id === selectedDeptId);
  const brandAccent = church.accentColor || '#8b5cf6';

  return (
    <div className={styles.page} style={{ ['--portal-accent' as any]: brandAccent }}>
      <header className={styles.topBar}>
        <button type="button" className={styles.backLink} onClick={() => navigate('/volunteer')}>
          <ChevronLeft size={18} /> Churches
        </button>
        <div className={styles.topActions}>
          <ThemeToggle />
          <button type="button" onClick={() => navigate('/login')} className={styles.signInBtn}>
            Already a Steward? Sign In
          </button>
        </div>
      </header>

      <main className={styles.portalMain}>
        {/* Branded Hero */}
        <section className={styles.portalHero}>
          <div className={styles.portalLogo}>
            {church.logoUrl ? (
              <img src={church.logoUrl} alt={church.name} />
            ) : (
              <Church size={36} style={{ color: brandAccent }} />
            )}
          </div>
          <div className={styles.heroPill}>
            <Sparkles size={14} /> Volunteer &amp; Ministry Sign-Up
          </div>
          <h1>Serve With Us at {church.name}</h1>
          {church.address && (
            <p className={styles.portalAddress}>
              <MapPin size={15} /> {church.address}
            </p>
          )}
          <p className={styles.portalWelcome}>{church.recruitmentWelcomeMessage}</p>
        </section>

        {confirmation ? (
          <section className={styles.confirmationCard}>
            <div className={styles.confirmIcon}>
              <CheckCircle2 size={48} />
            </div>
            <h2>Thank You for Stepping Forward!</h2>
            <p>
              Your expression of interest to serve in <strong>{confirmation.departmentName}</strong> at{' '}
              <strong>{confirmation.churchName}</strong> has been sent directly to ministry leadership.
            </p>
            <div className={styles.refBadge}>
              Reference Code: <strong>{confirmation.referenceCode}</strong>
            </div>
            <p className={styles.confirmNext}>
              What happens next? A ministry leader will review your details and email your personal Katarly invitation link with your serving rhythm already pre-loaded.
            </p>
            <div className={styles.confirmActions}>
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={() => {
                  setConfirmation(null);
                  setName('');
                  setEmail('');
                  setPhone('');
                  setNote('');
                  setSelectedSkills([]);
                  setGdprConsent(false);
                }}
              >
                Submit Another Application
              </button>
              <button type="button" className={styles.primaryBtn} onClick={() => navigate('/login')}>
                Go to Member Portal
              </button>
            </div>
          </section>
        ) : (
          <>
            {/* Open Ministry Cards */}
            {departments.length > 0 && (
              <section className={styles.ministrySection}>
                <div className={styles.sectionHead}>
                  <h2>Open Ministry Teams</h2>
                  <p>Select a team below to pre-fill your application, or apply generally if you're still exploring.</p>
                </div>
                <div className={styles.deptGrid}>
                  {departments.map((dept) => {
                    const isSelected = selectedDeptId === dept._id;
                    return (
                      <div
                        key={dept._id}
                        className={`${styles.deptCard} ${isSelected ? styles.deptCardSelected : ''}`}
                      >
                        <div className={styles.deptCardHead}>
                          <h3>{dept.name}</h3>
                          {dept.requiresSafeguarding && (
                            <span className={styles.dbsBadge} title="Valid DBS / Safeguarding clearance required">
                              <ShieldCheck size={13} /> DBS Required
                            </span>
                          )}
                        </div>
                        <p className={styles.deptDesc}>{dept.description}</p>
                        {dept.subunits.length > 0 && (
                          <div className={styles.subunitChips}>
                            {dept.subunits.map((sub) => (
                              <span key={sub._id} className={styles.subunitChip}>
                                {sub.name}
                              </span>
                            ))}
                          </div>
                        )}
                        <button
                          type="button"
                          className={`${styles.chooseBtn} ${isSelected ? styles.chooseBtnActive : ''}`}
                          onClick={() => handleChooseMinistry(dept._id)}
                        >
                          {isSelected ? 'Selected — Complete Form Below' : 'Apply for This Team'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Application Form */}
            <section ref={formSectionRef} className={styles.formCard}>
              <div className={styles.formHeader}>
                <h2>Expression of Interest</h2>
                <p>Tell us a little about yourself and when you're normally available to serve.</p>
              </div>

              {error && <div className={styles.errorBanner}>{error}</div>}

              <form onSubmit={handleSubmit} className={styles.form}>
                <div className={styles.row}>
                  <div className={styles.field}>
                    <label htmlFor="vol-name">Full Name *</label>
                    <input
                      id="vol-name"
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="e.g. Grace Adeyemi"
                      className={styles.input}
                    />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor="vol-email">Email Address *</label>
                    <input
                      id="vol-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="grace@example.com"
                      className={styles.input}
                    />
                  </div>
                </div>

                <div className={styles.row}>
                  <div className={styles.field}>
                    <label htmlFor="vol-phone">Mobile Phone (Optional)</label>
                    <input
                      id="vol-phone"
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+44 7700 900000"
                      className={styles.input}
                    />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor="vol-dept">Preferred Ministry</label>
                    <select
                      id="vol-dept"
                      value={selectedDeptId}
                      onChange={(e) => {
                        setSelectedDeptId(e.target.value);
                        setSelectedSubunitId('');
                      }}
                      className={styles.input}
                    >
                      <option value="">Not sure yet — Help me find a fit</option>
                      {departments.map((d) => (
                        <option key={d._id} value={d._id}>
                          {d.name} {d.requiresSafeguarding ? '(DBS Required)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {activeDept && activeDept.subunits.length > 0 && (
                  <div className={styles.field}>
                    <label htmlFor="vol-sub">Preferred Unit within {activeDept.name} (Optional)</label>
                    <select
                      id="vol-sub"
                      value={selectedSubunitId}
                      onChange={(e) => setSelectedSubunitId(e.target.value)}
                      className={styles.input}
                    >
                      <option value="">Any unit where help is needed</option>
                      {activeDept.subunits.map((s) => (
                        <option key={s._id} value={s._id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {activeDept?.requiresSafeguarding && (
                  <div className={styles.dbsNotice}>
                    <ShieldCheck size={18} />
                    <span>
                      <strong>Safeguarding Notice:</strong> {activeDept.name} involves working with vulnerable groups. A valid DBS / safeguarding check will be arranged with church leadership before active rostering.
                    </span>
                  </div>
                )}

                <div className={styles.field}>
                  <label>Gifts, Experience &amp; Interests (Select all that apply)</label>
                  <div className={styles.skillsGrid}>
                    {SUGGESTED_SKILLS.map((skill) => {
                      const active = selectedSkills.includes(skill);
                      return (
                        <button
                          key={skill}
                          type="button"
                          aria-pressed={active}
                          onClick={() => toggleSkill(skill)}
                          className={`${styles.skillTag} ${active ? styles.skillTagActive : ''}`}
                        >
                          {skill}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className={styles.availabilityWrap}>
                  <AvailabilityMatrix
                    initialAvailability={availability}
                    onChange={(next) => setAvailability(next)}
                    title="Preferred Serving Rhythm (Optional)"
                    subtitle="Tap the services you can typically serve each month—this carries directly into your steward profile once approved."
                  />
                </div>

                <div className={styles.field}>
                  <label htmlFor="vol-note">Tell Us About Your Heart to Serve (Optional)</label>
                  <textarea
                    id="vol-note"
                    rows={3}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Share any relevant experience, questions, or how long you've attended..."
                    className={styles.textarea}
                  />
                </div>

                <label className={styles.consentRow}>
                  <input
                    type="checkbox"
                    checked={gdprConsent}
                    onChange={(e) => setGdprConsent(e.target.checked)}
                    required
                  />
                  <span>
                    I consent to <strong>{church.name}</strong> securely storing my contact details and availability for volunteer onboarding and ministry coordination in accordance with church data protection policies (UK GDPR).
                  </span>
                </label>

                <button
                  type="submit"
                  disabled={isSubmitting || !gdprConsent}
                  className={styles.submitBtn}
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 size={18} className="animate-spin" /> Submitting Application...
                    </>
                  ) : (
                    <>
                      <Send size={18} /> Submit Volunteer Interest
                    </>
                  )}
                </button>
              </form>
            </section>
          </>
        )}
      </main>
    </div>
  );
};
