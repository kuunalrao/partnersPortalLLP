'use client';

import React, { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { collection, doc, getDoc, getDocs, query, setDoc, updateDoc, where } from 'firebase/firestore';
import { sendPasswordResetEmail } from 'firebase/auth';
import {
  Search,
  UserPlus,
  CheckCircle2,
  AlertTriangle,
  Lock,
  ChevronLeft,
  ChevronRight,
  IndianRupee,
  ShieldCheck,
  Edit3,
  Trash2,
  FileText,
  RotateCcw,
  KeyRound,
  Mail,
  Ban,
  Users,
  Wand2,
} from 'lucide-react';
import { AppShell, SideDrawer } from '@/components/shell/AppShell';
import { SearchableSelect, type SelectOption } from '@/components/ui/SearchableSelect';
import {
  DateRangeFilter,
  EMPTY_DATE_RANGE,
  isEpochInDateRange,
  type DateRangeValue,
} from '@/components/ui/DateRangeFilter';
import { RecordDetailModal } from '@/components/ui/RecordDetailModal';
import { useAuth } from '@/context/AuthContext';
import { auth, db } from '@/lib/firebase/config';
import { localDb } from '@/lib/db/dexie';
import {
  adminCreateUser,
  adminToggleUserDisabled,
  isAdminApiConfigured,
} from '@/lib/utils/adminApi';
import { formatPhoneE164, generateBusinessCode } from '@/lib/utils/lockKey';
import { appendAuditLog } from '@/lib/utils/auditLog';
import { daysRemaining, formatDateIST, formatDateTimeIST, formatINR } from '@/lib/utils/format';
import type {
  ActiveRetainerDoc,
  CommissionLedgerDoc,
  PartnerOrgDoc,
  PartnerPrivateDoc,
  PartnerTier,
  PartnerUserDoc,
  PortalRole,
} from '@/types/partnerSchema';

const PAGE_SIZE = 20;
const SIXTY_DAYS_MS = 60 * 24 * 60 * 60 * 1000;

const PARTNER_TYPE_OPTIONS: SelectOption[] = [
  { value: 'COACH', label: 'Business Coach' },
  { value: 'CA_CFO', label: 'CA / Virtual CFO' },
  { value: 'WORKSPACE_RESELLER', label: 'Workspace Reseller' },
  { value: 'AGENCY', label: 'Agency' },
  { value: 'CLIENT_REF', label: 'Client Referrer' },
];

const TIER_OPTIONS: SelectOption[] = [
  { value: 'TIER1_INTRO_10', label: 'Tier 1 Intro (10%)' },
  { value: 'TIER2_COSELL_15', label: 'Tier 2 Co-Sell (15%)' },
  { value: 'CLIENT_REF_10K', label: 'Client Referrer (10k / P3)' },
];

const STATUS_OPTIONS: SelectOption[] = [
  { value: 'INVITED', label: 'Invited' },
  { value: 'KYC_REVIEW', label: 'KYC Review' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'PAUSED', label: 'Paused' },
  { value: 'TERMINATED', label: 'Terminated' },
];

const KYC_OPTIONS: SelectOption[] = [
  { value: 'PENDING', label: 'Pending' },
  { value: 'KYC_SUBMITTED', label: 'KYC Submitted' },
  { value: 'L1_VERIFIED', label: 'L1 Ops Verified' },
  { value: 'L2_VERIFIED', label: 'L2 Finance Verified' },
  { value: 'REJECTED', label: 'Rejected' },
];

const TDS_OPTIONS: SelectOption[] = [
  { value: 'PENDING_CA', label: 'Pending CA Confirmation' },
  { value: '194H', label: 'Section 194H (Commission)' },
  { value: '194J', label: 'Section 194J (Professional)' },
  { value: 'EXEMPT', label: 'Exempt / NA' },
];

const PARTNER_ROLE_OPTIONS: SelectOption[] = [
  { value: 'partner_admin', label: 'Partner Admin (Org Owner)' },
  { value: 'partner_member', label: 'Partner Sales Rep (No INR)' },
  { value: 'client_referrer', label: 'Client Referrer' },
];

function currentYearMonthIST(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(new Date());
  return `${parts.find((p) => p.type === 'year')?.value}-${parts.find((p) => p.type === 'month')?.value}`;
}

function addMonthsYM(ym: string, offset: number): string {
  const [yStr, mStr] = ym.split('-');
  const d = new Date(Number(yStr), Number(mStr) - 1 + offset, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function genPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789@#';
  let out = 'Awf@';
  for (let i = 0; i < 8; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

export default function HQPartnersDirectoryPage() {
  const { user, role } = useAuth();

  const partners = useLiveQuery(
    async () => (localDb ? localDb.partners.reverse().sortBy('updatedAt') : []),
    [],
    []
  );
  const retainers = useLiveQuery(
    async () => (localDb ? localDb.active_retainers.toArray() : []),
    [],
    []
  );

  // Filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [tierFilter, setTierFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [kycFilter, setKycFilter] = useState('ALL');
  const [freezeFilter, setFreezeFilter] = useState('ALL');
  const [cityFilter, setCityFilter] = useState('ALL');
  const [showArchived, setShowArchived] = useState(false);
  const [dateRange, setDateRange] = useState<DateRangeValue>(EMPTY_DATE_RANGE);
  const [page, setPage] = useState(1);

  // Dossier & Modals
  const [selectedOrg, setSelectedOrg] = useState<PartnerOrgDoc | null>(null);
  const [inspectOrg, setInspectOrg] = useState<PartnerOrgDoc | null>(null);
  const [orgKyc, setOrgKyc] = useState<PartnerPrivateDoc | null>(null);
  const [orgUsers, setOrgUsers] = useState<PartnerUserDoc[]>([]);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // Create / Edit Partner Drawer
  const [partnerFormOpen, setPartnerFormOpen] = useState(false);
  const [editingPartner, setEditingPartner] = useState<PartnerOrgDoc | null>(null);
  const [orgName, setOrgName] = useState('');
  const [contactName, setContactName] = useState('');
  const [orgEmail, setOrgEmail] = useState('');
  const [orgPhone, setOrgPhone] = useState('');
  const [orgCity, setOrgCity] = useState('');
  const [orgType, setOrgType] = useState<PartnerOrgDoc['partner_type']>('COACH');
  const [orgTier, setOrgTier] = useState<PartnerTier>('TIER1_INTRO_10');
  const [orgStatus, setOrgStatus] = useState<PartnerOrgDoc['status']>('ACTIVE');
  const [orgKycStatus, setOrgKycStatus] = useState<PartnerOrgDoc['kyc_status']>('L2_VERIFIED');
  const [alsoCreateLogin, setAlsoCreateLogin] = useState(true);
  const [initialAdminPwd, setInitialAdminPwd] = useState('');

  // Quick Add Partner User inside Dossier
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPhone, setNewUserPhone] = useState('');
  const [newUserRole, setNewUserRole] = useState<PortalRole>('partner_admin');
  const [newUserPwd, setNewUserPwd] = useState('');

  // KYC Inline Editor inside Dossier
  const [editingKyc, setEditingKyc] = useState(false);
  const [kycLegalName, setKycLegalName] = useState('');
  const [kycPan, setKycPan] = useState('');
  const [kycGstin, setKycGstin] = useState('');
  const [kycBankName, setKycBankName] = useState('');
  const [kycIfsc, setKycIfsc] = useState('');
  const [kycAccMasked, setKycAccMasked] = useState('');
  const [kycTdsSection, setKycTdsSection] = useState<PartnerPrivateDoc['tds_section']>('194H');
  const [kycTdsRate, setKycTdsRate] = useState<number>(5);

  // Quick Add Retainer form
  const [newClientAlias, setNewClientAlias] = useState('');
  const [newRetainerBase, setNewRetainerBase] = useState(35000);

  const isFinanceOrFounder = role === 'super_admin' || role === 'finance_admin';
  const adminApiReady = isAdminApiConfigured();

  const cityOptions: SelectOption[] = useMemo(() => {
    const set = new Set<string>();
    partners.forEach((p) => {
      if (p.city) set.add(p.city.trim());
    });
    return [
      { value: 'ALL', label: 'All Cities' },
      ...Array.from(set)
        .sort()
        .map((c) => ({ value: c, label: c })),
    ];
  }, [partners]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return partners.filter((p) => {
      if (!showArchived && p.isDeleted) return false;
      if (q) {
        const hay = `${p.org_name} ${p.partner_code} ${p.primary_contact_name} ${p.city} ${p.email} ${p.phone_e164}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (statusFilter !== 'ALL' && p.status !== statusFilter) return false;
      if (tierFilter !== 'ALL' && p.current_tier !== tierFilter) return false;
      if (typeFilter !== 'ALL' && p.partner_type !== typeFilter) return false;
      if (kycFilter !== 'ALL' && p.kyc_status !== kycFilter) return false;
      if (freezeFilter === 'FROZEN' && !p.payout_freeze) return false;
      if (freezeFilter === 'CLEAR' && p.payout_freeze) return false;
      if (cityFilter !== 'ALL' && p.city.trim() !== cityFilter) return false;
      if (!isEpochInDateRange(p.createdAt || p.updatedAt, dateRange)) return false;
      return true;
    });
  }, [partners, showArchived, search, statusFilter, tierFilter, typeFilter, kycFilter, freezeFilter, cityFilter, dateRange]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pagedPartners = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filtered.slice(start, start + PAGE_SIZE);
  }, [filtered, page]);

  const orgRetainers = useMemo(() => {
    if (!selectedOrg) return [];
    return retainers.filter((r) => r.partnerOrgId === selectedOrg.id);
  }, [retainers, selectedOrg]);

  const clearAllFilters = () => {
    setSearch('');
    setStatusFilter('ALL');
    setTierFilter('ALL');
    setTypeFilter('ALL');
    setKycFilter('ALL');
    setFreezeFilter('ALL');
    setCityFilter('ALL');
    setShowArchived(false);
    setDateRange(EMPTY_DATE_RANGE);
    setPage(1);
  };

  const openDossier = async (org: PartnerOrgDoc) => {
    setSelectedOrg(org);
    setOrgKyc(null);
    setOrgUsers([]);
    setEditingKyc(false);
    setNewUserName('');
    setNewUserEmail('');
    setNewUserPhone('');
    setNewUserPwd(genPassword());
    setNewUserRole(org.current_tier === 'CLIENT_REF_10K' ? 'client_referrer' : 'partner_admin');

    try {
      const usersSnap = await getDocs(
        query(collection(db, 'partner_users'), where('partnerOrgId', '==', org.id))
      );
      setOrgUsers(usersSnap.docs.map((d) => d.data() as PartnerUserDoc).filter((u) => !u.isDeleted));
    } catch {
      // Ignore if empty
    }

    if (isFinanceOrFounder) {
      try {
        const snap = await getDoc(doc(db, 'partner_private', org.id));
        if (snap.exists()) {
          const data = snap.data() as PartnerPrivateDoc;
          setOrgKyc(data);
          setKycLegalName(data.legal_entity_name || org.org_name);
          setKycPan(data.pan_number || '');
          setKycGstin(data.gstin || '');
          setKycBankName(data.bank_name || '');
          setKycIfsc(data.bank_ifsc || '');
          setKycAccMasked(data.bank_account_no_masked || '');
          setKycTdsSection(data.tds_section || '194H');
          setKycTdsRate(data.tds_rate_pct ?? 5);
        } else {
          setKycLegalName(org.org_name);
          setKycPan('');
          setKycGstin('');
          setKycBankName('');
          setKycIfsc('');
          setKycAccMasked('');
          setKycTdsSection('194H');
          setKycTdsRate(5);
        }
      } catch {
        // Vault restricted
      }
    }
  };

  const openCreatePartner = () => {
    setEditingPartner(null);
    setOrgName('');
    setContactName('');
    setOrgEmail('');
    setOrgPhone('');
    setOrgCity('');
    setOrgType('COACH');
    setOrgTier('TIER1_INTRO_10');
    setOrgStatus('ACTIVE');
    setOrgKycStatus('PENDING');
    setAlsoCreateLogin(adminApiReady);
    setInitialAdminPwd(genPassword());
    setPartnerFormOpen(true);
  };

  const openEditPartner = (org: PartnerOrgDoc) => {
    setEditingPartner(org);
    setOrgName(org.org_name);
    setContactName(org.primary_contact_name);
    setOrgEmail(org.email);
    setOrgPhone(org.phone_e164);
    setOrgCity(org.city);
    setOrgType(org.partner_type);
    setOrgTier(org.current_tier);
    setOrgStatus(org.status);
    setOrgKycStatus(org.kyc_status);
    setAlsoCreateLogin(false);
    setPartnerFormOpen(true);
  };

  const handleSavePartner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !role) return;
    setBusy(true);
    setFeedback(null);

    try {
      const now = Date.now();
      const rate: 0 | 10 | 15 =
        orgTier === 'TIER2_COSELL_15' ? 15 : orgTier === 'CLIENT_REF_10K' ? 0 : 10;

      if (editingPartner) {
        const patch = {
          org_name: orgName.trim(),
          primary_contact_name: contactName.trim(),
          email: orgEmail.trim().toLowerCase(),
          phone_e164: formatPhoneE164(orgPhone),
          city: orgCity.trim(),
          partner_type: orgType,
          current_tier: orgTier,
          commission_rate_pct: rate,
          status: orgStatus,
          kyc_status: orgKycStatus,
          updatedAt: now,
        };
        await updateDoc(doc(db, 'partners', editingPartner.id), patch);
        if (selectedOrg?.id === editingPartner.id) {
          setSelectedOrg({ ...selectedOrg, ...patch });
        }
        await appendAuditLog({
          actorUid: user.uid,
          actorRole: role,
          partnerOrgId: editingPartner.id,
          action: 'PARTNER_ORG_UPDATED',
          targetCollection: 'partners',
          targetDocId: editingPartner.id,
          beforeSnapshot: { org_name: editingPartner.org_name, tier: editingPartner.current_tier, status: editingPartner.status },
          afterSnapshot: patch,
        });
        setFeedback({ type: 'ok', msg: `Partner ${patch.org_name} updated successfully.` });
      } else {
        const orgId = `org_${now}_${Math.random().toString(36).slice(2, 6)}`;
        const orgDoc: PartnerOrgDoc = {
          id: orgId,
          module: 'partners',
          branchId: orgId,
          partner_code: generateBusinessCode('AWF-PTR'),
          org_name: orgName.trim(),
          partner_type: orgType,
          primary_contact_name: contactName.trim(),
          email: orgEmail.trim().toLowerCase(),
          phone_e164: formatPhoneE164(orgPhone),
          city: orgCity.trim(),
          current_tier: orgTier,
          commission_rate_pct: rate,
          kyc_status: orgKycStatus,
          payout_freeze: false,
          agreement_version: 'LLP-PTR-2026-v1.0',
          active_client_count: 0,
          total_deals_registered: 0,
          total_deals_won: 0,
          total_earned_inr: 0,
          total_paid_inr: 0,
          pending_eligible_inr: 0,
          quality_score_pct: 100,
          status: orgStatus,
          createdAt: now,
          updatedAt: now,
          createdBy: user.uid,
          synced: 1,
          isDeleted: false,
        };

        await setDoc(doc(db, 'partners', orgId), orgDoc);
        await appendAuditLog({
          actorUid: user.uid,
          actorRole: role,
          partnerOrgId: orgId,
          action: 'PARTNER_ORG_CREATED',
          targetCollection: 'partners',
          targetDocId: orgId,
          afterSnapshot: { partner_code: orgDoc.partner_code, tier: orgTier, status: orgStatus },
        });

        let loginNote = '';
        if (alsoCreateLogin && adminApiReady && role === 'super_admin' && initialAdminPwd.trim().length >= 6) {
          const loginRole: PortalRole =
            orgTier === 'CLIENT_REF_10K' ? 'client_referrer' : 'partner_admin';
          await adminCreateUser({
            fullName: orgDoc.primary_contact_name,
            email: orgDoc.email,
            password: initialAdminPwd.trim(),
            phoneE164: orgDoc.phone_e164,
            role: loginRole,
            partnerOrgId: orgId,
          });
          loginNote = ` + ${loginRole} login created & activated immediately!`;
        }

        setFeedback({
          type: 'ok',
          msg: `Partner ${orgDoc.org_name} (${orgDoc.partner_code}) onboarded${loginNote}`,
        });
      }

      setPartnerFormOpen(false);
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Could not save partner organization.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleArchivePartner = async (org: PartnerOrgDoc) => {
    if (!user || role !== 'super_admin') return;
    if (!window.confirm(`Archive partner ${org.org_name}? Record will be soft-deleted and status set to TERMINATED.`)) {
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const now = Date.now();
      await updateDoc(doc(db, 'partners', org.id), {
        status: 'TERMINATED',
        isDeleted: true,
        updatedAt: now,
      });
      await appendAuditLog({
        actorUid: user.uid,
        actorRole: role,
        partnerOrgId: org.id,
        action: 'PARTNER_ORG_ARCHIVED',
        targetCollection: 'partners',
        targetDocId: org.id,
        afterSnapshot: { status: 'TERMINATED', isDeleted: true },
      });
      if (selectedOrg?.id === org.id) setSelectedOrg(null);
      setInspectOrg(null);
      setFeedback({ type: 'ok', msg: `Partner ${org.org_name} archived cleanly.` });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to archive partner.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveKycVault = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrg || !user || !role || !isFinanceOrFounder) return;
    setBusy(true);
    setFeedback(null);
    try {
      const now = Date.now();
      const kycPayload: PartnerPrivateDoc = {
        id: selectedOrg.id,
        module: 'partner_private',
        branchId: selectedOrg.id,
        partnerOrgId: selectedOrg.id,
        legal_entity_name: kycLegalName.trim() || selectedOrg.org_name,
        pan_number: kycPan.trim().toUpperCase(),
        gst_registered: Boolean(kycGstin.trim()),
        ...(kycGstin.trim() ? { gstin: kycGstin.trim().toUpperCase() } : {}),
        bank_account_holder: kycLegalName.trim() || selectedOrg.org_name,
        bank_name: kycBankName.trim(),
        bank_account_no_masked: kycAccMasked.trim(),
        bank_account_hash: orgKyc?.bank_account_hash || `hq_verified_${now}`,
        bank_ifsc: kycIfsc.trim().toUpperCase(),
        tds_section: kycTdsSection,
        tds_rate_pct: Number(kycTdsRate) || 0,
        signed_agreement_url: orgKyc?.signed_agreement_url || '',
        cancelled_cheque_url: orgKyc?.cancelled_cheque_url || '',
        pan_card_url: orgKyc?.pan_card_url || '',
        verified_by_finance_uid: user.uid,
        verified_at: now,
        status: 'VERIFIED',
        createdAt: orgKyc?.createdAt || now,
        updatedAt: now,
        createdBy: orgKyc?.createdBy || user.uid,
        synced: 1,
        isDeleted: false,
      };
      await setDoc(doc(db, 'partner_private', selectedOrg.id), kycPayload, { merge: true });
      await updateDoc(doc(db, 'partners', selectedOrg.id), {
        kyc_status: 'L2_VERIFIED',
        payout_freeze: false,
        updatedAt: now,
      });
      setOrgKyc(kycPayload);
      setSelectedOrg({ ...selectedOrg, kyc_status: 'L2_VERIFIED', payout_freeze: false });
      setEditingKyc(false);
      await appendAuditLog({
        actorUid: user.uid,
        actorRole: role,
        partnerOrgId: selectedOrg.id,
        action: 'KYC_VAULT_UPDATED_BY_HQ',
        targetCollection: 'partner_private',
        targetDocId: selectedOrg.id,
        afterSnapshot: { pan_number: kycPayload.pan_number, tds_section: kycPayload.tds_section, status: 'VERIFIED' },
      });
      setFeedback({ type: 'ok', msg: 'KYC & Banking Vault updated and verified.' });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to save KYC vault.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePartnerUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrg || !user || !role) return;
    setBusy(true);
    setFeedback(null);
    try {
      if (adminApiReady && role === 'super_admin') {
        await adminCreateUser({
          fullName: newUserName.trim(),
          email: newUserEmail.trim().toLowerCase(),
          password: newUserPwd.trim(),
          phoneE164: newUserPhone.trim() ? formatPhoneE164(newUserPhone) : '',
          role: newUserRole,
          partnerOrgId: selectedOrg.id,
        });
        setFeedback({
          type: 'ok',
          msg: `Login created & JWT claims minted for ${newUserEmail.trim()} (${newUserRole}).`,
        });
      } else {
        const now = Date.now();
        const uid = `usr_${now}_${Math.random().toString(36).slice(2, 6)}`;
        const uDoc: PartnerUserDoc = {
          id: uid,
          module: 'partner_users',
          branchId: selectedOrg.id,
          uid,
          partnerOrgId: selectedOrg.id,
          full_name: newUserName.trim(),
          email: newUserEmail.trim().toLowerCase(),
          phone_e164: newUserPhone.trim() ? formatPhoneE164(newUserPhone) : '',
          role: newUserRole,
          mfa_enabled: false,
          status: 'INVITED',
          createdAt: now,
          updatedAt: now,
          createdBy: user.uid,
          synced: 1,
          isDeleted: false,
        };
        await setDoc(doc(db, 'partner_users', uid), uDoc);
        setFeedback({
          type: 'ok',
          msg: `User ${uDoc.email} added to directory. Configure NEXT_PUBLIC_ADMIN_API_URL for 1-click Auth creation.`,
        });
      }
      setNewUserName('');
      setNewUserEmail('');
      setNewUserPhone('');
      setNewUserPwd(genPassword());
      await openDossier(selectedOrg);
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to create partner user.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePartnerUser = async (u: PartnerUserDoc) => {
    if (!selectedOrg || !user || !role) return;
    const suspend = u.status !== 'SUSPENDED';
    setBusy(true);
    try {
      if (adminApiReady && role === 'super_admin' && !u.uid.startsWith('usr_') && !u.uid.startsWith('pending_')) {
        await adminToggleUserDisabled({ uid: u.uid, disabled: suspend });
      } else {
        await updateDoc(doc(db, 'partner_users', u.id), {
          status: suspend ? 'SUSPENDED' : 'ACTIVE',
          updatedAt: Date.now(),
        });
      }
      await openDossier(selectedOrg);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateRetainer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrg || !user || !role || !isFinanceOrFounder) return;
    setBusy(true);
    setFeedback(null);
    try {
      const now = Date.now();
      const retId = `ret_${now}_${Math.random().toString(36).slice(2, 6)}`;
      const startYM = currentYearMonthIST();
      const retDoc: ActiveRetainerDoc = {
        id: retId,
        module: 'active_retainers',
        branchId: selectedOrg.id,
        retainer_code: generateBusinessCode('RET'),
        partnerOrgId: selectedOrg.id,
        deal_id: `manual_${now}`,
        client_display_name: newClientAlias.trim(),
        client_staff_band: newRetainerBase > 35000 ? '351_TO_500' : '50_TO_150',
        contract_type: newRetainerBase === 35000 ? 'STANDARD_35K' : 'ENTERPRISE_SOW',
        base_monthly_retainer_inr: Number(newRetainerBase) || 35000,
        commission_pct_locked: selectedOrg.commission_rate_pct,
        flat_referral_reward_inr: selectedOrg.current_tier === 'CLIENT_REF_10K' ? 10000 : undefined,
        reward_mode: selectedOrg.current_tier === 'CLIENT_REF_10K' ? 'CREDIT' : 'COMMISSION',
        cap_months: 12,
        months_paid_count: 0,
        billing_start_month: startYM,
        clawback_until_month: addMonthsYM(startYM, 3),
        status: 'AWAITING_M1',
        createdAt: now,
        updatedAt: now,
        createdBy: user.uid,
        synced: 1,
        isDeleted: false,
      };
      await setDoc(doc(db, 'active_retainers', retId), retDoc);
      await appendAuditLog({
        actorUid: user.uid,
        actorRole: role,
        partnerOrgId: selectedOrg.id,
        action: 'ACTIVE_RETAINER_CREATED',
        targetCollection: 'active_retainers',
        targetDocId: retId,
        afterSnapshot: { retainer_code: retDoc.retainer_code, base_inr: retDoc.base_monthly_retainer_inr },
      });
      setNewClientAlias('');
      setFeedback({ type: 'ok', msg: `Retainer ${retDoc.retainer_code} added (Awaiting M1).` });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to create retainer.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleMarkMonthPaid = async (ret: ActiveRetainerDoc) => {
    if (!selectedOrg || !user || !role || !isFinanceOrFounder) return;
    if (ret.months_paid_count >= 12 || ret.status === 'CAP_COMPLETED') {
      setFeedback({
        type: 'err',
        msg: `${ret.retainer_code} has completed Month 12. Month 13+ automatically accrues INR 0.`,
      });
      return;
    }

    setBusy(true);
    setFeedback(null);
    try {
      const now = Date.now();
      const nextMonthIdx = (ret.months_paid_count || 0) + 1;
      const billingMonth = addMonthsYM(ret.billing_start_month, nextMonthIdx - 1);
      const baseExGst = ret.base_monthly_retainer_inr;
      const gstExcluded = Math.round(baseExGst * 0.18);

      const isFlatRef = ret.reward_mode === 'CREDIT' && nextMonthIdx === 1;
      const grossComm = isFlatRef
        ? ret.flat_referral_reward_inr || 10000
        : Math.round(baseExGst * (ret.commission_pct_locked / 100));

      const entryId = `com_${ret.id}_M${String(nextMonthIdx).padStart(2, '0')}`;
      const entryCode = `COM-${billingMonth.replace('-', '')}-${ret.retainer_code.slice(-4)}-M${String(
        nextMonthIdx
      ).padStart(2, '0')}`;

      const ledgerEntry: CommissionLedgerDoc = {
        id: entryId,
        module: 'commission_ledger',
        branchId: ret.partnerOrgId,
        entry_code: entryCode,
        partnerOrgId: ret.partnerOrgId,
        retainer_id: ret.id,
        billing_month: billingMonth,
        month_index: nextMonthIdx,
        client_collected_base_inr: baseExGst,
        client_gst_excluded_inr: gstExcluded,
        client_paid_date: new Date().toISOString().slice(0, 10),
        entry_type: isFlatRef ? 'CLIENT_REF_CREDIT' : 'RECURRING_COMM',
        commission_pct: ret.commission_pct_locked,
        gross_commission_inr: grossComm,
        partner_gst_inr: 0,
        tds_section: 'NA',
        tds_deducted_inr: 0,
        net_payable_inr: grossComm,
        invoice_deadline_ms: now + SIXTY_DAYS_MS,
        status: 'CLIENT_PAID_ELIGIBLE',
        createdAt: now,
        updatedAt: now,
        createdBy: user.uid,
        synced: 1,
        isDeleted: false,
      };

      await setDoc(doc(db, 'commission_ledger', entryId), ledgerEntry);

      const nextStatus: ActiveRetainerDoc['status'] =
        nextMonthIdx >= 12 ? 'CAP_COMPLETED' : 'ACTIVE';
      await updateDoc(doc(db, 'active_retainers', ret.id), {
        months_paid_count: nextMonthIdx,
        status: nextStatus,
        updatedAt: now,
      });

      await appendAuditLog({
        actorUid: user.uid,
        actorRole: role,
        partnerOrgId: ret.partnerOrgId,
        action: `RETAINER_MONTH_${nextMonthIdx}_MARKED_PAID`,
        targetCollection: 'commission_ledger',
        targetDocId: entryId,
        afterSnapshot: {
          entry_code: entryCode,
          base_ex_gst: baseExGst,
          gross_commission_inr: grossComm,
          cap_status: nextStatus,
        },
      });

      setFeedback({
        type: 'ok',
        msg: `Month ${nextMonthIdx} recorded (${entryCode}): ${formatINR(grossComm)} eligible (+60d invoice deadline).`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to mark retainer month paid.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleStatusToggle = async (nextStatus: PartnerOrgDoc['status']) => {
    if (!selectedOrg || !user || !role) return;
    setBusy(true);
    try {
      const now = Date.now();
      await updateDoc(doc(db, 'partners', selectedOrg.id), {
        status: nextStatus,
        updatedAt: now,
      });
      setSelectedOrg({ ...selectedOrg, status: nextStatus });
      await appendAuditLog({
        actorUid: user.uid,
        actorRole: role,
        partnerOrgId: selectedOrg.id,
        action: `PARTNER_STATUS_${nextStatus}`,
        targetCollection: 'partners',
        targetDocId: selectedOrg.id,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleTierOverride = async (nextTier: PartnerTier) => {
    if (!selectedOrg || !user || role !== 'super_admin') return;
    const rate: 0 | 10 | 15 =
      nextTier === 'TIER2_COSELL_15' ? 15 : nextTier === 'CLIENT_REF_10K' ? 0 : 10;
    setBusy(true);
    try {
      const now = Date.now();
      await updateDoc(doc(db, 'partners', selectedOrg.id), {
        current_tier: nextTier,
        commission_rate_pct: rate,
        updatedAt: now,
      });
      setSelectedOrg({ ...selectedOrg, current_tier: nextTier, commission_rate_pct: rate });
      await appendAuditLog({
        actorUid: user.uid,
        actorRole: role,
        partnerOrgId: selectedOrg.id,
        action: 'PARTNER_TIER_UPDATED',
        targetCollection: 'partners',
        targetDocId: selectedOrg.id,
        afterSnapshot: { nextTier, commission_rate_pct: rate },
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell
      pageTitle="Partner Directory & Tier Audit"
      pageSubtitle="Full Partner CRUD, KYC Vault, inline User provisioning, and M1–M12 billing triggers"
      allowedRoles={['super_admin', 'finance_admin', 'partner_ops']}
      headerActions={
        (role === 'super_admin' || role === 'partner_ops') && (
          <button
            type="button"
            onClick={openCreatePartner}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white text-brand-ink hover:bg-slate-50 text-xs sm:text-sm font-bold shadow-sm"
          >
            <UserPlus className="w-4 h-4" />
            <span>Onboard Partner</span>
          </button>
        )
      }
    >
      {feedback && (
        <div
          className={`mb-5 p-3.5 rounded-xl border text-xs flex items-center gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.msg}</span>
        </div>
      )}

      {/* Rich Searchable Filters & Date Range Bar */}
      <div className="awf-card p-4 mb-5 space-y-3.5">
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
              Search Partners
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Org, code, contact, city, phone..."
                className="w-full h-10 pl-9 pr-3 rounded-lg border border-border text-xs sm:text-sm"
              />
            </div>
          </div>

          <SearchableSelect
            label="Account Status"
            value={statusFilter}
            onChange={(v) => { setStatusFilter(v); setPage(1); }}
            options={[{ value: 'ALL', label: 'All Statuses' }, ...STATUS_OPTIONS]}
            clearable
          />

          <SearchableSelect
            label="Commission Tier"
            value={tierFilter}
            onChange={(v) => { setTierFilter(v); setPage(1); }}
            options={[{ value: 'ALL', label: 'All Tiers' }, ...TIER_OPTIONS]}
            clearable
          />

          <SearchableSelect
            label="Partner Type"
            value={typeFilter}
            onChange={(v) => { setTypeFilter(v); setPage(1); }}
            options={[{ value: 'ALL', label: 'All Types' }, ...PARTNER_TYPE_OPTIONS]}
            clearable
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end pt-2 border-t border-border/70">
          <div className="md:col-span-4">
            <DateRangeFilter
              label="Onboarded Date Range"
              value={dateRange}
              onChange={(r) => { setDateRange(r); setPage(1); }}
              compact
            />
          </div>

          <div className="md:col-span-2">
            <SearchableSelect
              label="KYC Status"
              value={kycFilter}
              onChange={(v) => { setKycFilter(v); setPage(1); }}
              options={[{ value: 'ALL', label: 'All KYC' }, ...KYC_OPTIONS]}
              clearable
              compact
            />
          </div>

          <div className="md:col-span-2">
            <SearchableSelect
              label="Payout Freeze"
              value={freezeFilter}
              onChange={(v) => { setFreezeFilter(v); setPage(1); }}
              options={[
                { value: 'ALL', label: 'All Freeze States' },
                { value: 'FROZEN', label: 'Frozen Only' },
                { value: 'CLEAR', label: 'Clear Only' },
              ]}
              clearable
              compact
            />
          </div>

          <div className="md:col-span-2">
            <SearchableSelect
              label="City"
              value={cityFilter}
              onChange={(v) => { setCityFilter(v); setPage(1); }}
              options={cityOptions}
              clearable
              compact
            />
          </div>

          <div className="md:col-span-2 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={clearAllFilters}
              className="w-full inline-flex items-center justify-center gap-1 px-3 h-9 rounded-lg border border-border bg-surface hover:bg-slate-50 text-xs font-semibold text-slate-600"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
          </div>
        </div>
      </div>

      {/* 20-Row Partner Registry */}
      <div className="awf-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-border bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4">Partner Org</th>
                <th className="py-3 px-4">Quality</th>
                <th className="py-3 px-4">Active Clients</th>
                <th className="py-3 px-4">Tier / Compliance</th>
                <th className="py-3 px-4">KYC &amp; Freeze</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">CRUD Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-sm">
              {pagedPartners.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-sm text-slate-500">
                    No partners match these filters. Click <strong>Onboard Partner</strong> to add one.
                  </td>
                </tr>
              ) : (
                pagedPartners.map((org) => {
                  const activeCount = retainers.filter(
                    (r) => r.partnerOrgId === org.id && r.status === 'ACTIVE'
                  ).length;
                  const tier2NonCompliant =
                    org.current_tier === 'TIER2_COSELL_15' && activeCount < 3;

                  return (
                    <tr
                      key={org.id}
                      onClick={() => void openDossier(org)}
                      className="hover:bg-slate-50/90 cursor-pointer transition-colors"
                    >
                      <td className="py-3 px-4">
                        <p className="text-xs font-bold text-navy">{org.org_name}</p>
                        <p className="text-[11px] text-slate-500">
                          {org.partner_code} &bull; {org.primary_contact_name} ({org.city})
                        </p>
                      </td>
                      <td className="py-3 px-4 text-xs font-semibold text-navy">
                        {org.quality_score_pct ?? 100}%
                      </td>
                      <td className="py-3 px-4 text-xs font-bold text-navy">{activeCount}</td>
                      <td className="py-3 px-4 text-xs">
                        {org.current_tier === 'TIER2_COSELL_15' ? (
                          tier2NonCompliant ? (
                            <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                              Below 3 ({activeCount}/3)
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              Tier 2 (15%)
                            </span>
                          )
                        ) : (
                          <span className="text-slate-600 font-medium">
                            {org.current_tier === 'CLIENT_REF_10K' ? 'Client Ref' : 'Tier 1 (10%)'}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <div className="flex flex-col gap-0.5">
                          <span className="text-[11px] font-semibold text-slate-600">
                            {org.kyc_status.replace(/_/g, ' ')}
                          </span>
                          {org.payout_freeze ? (
                            <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-red-700">
                              <Lock className="w-3 h-3" /> Payout Frozen
                            </span>
                          ) : (
                            <span className="text-[10.5px] text-emerald-700">Payout Clear</span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-[11px] font-semibold text-navy">
                          {org.isDeleted ? 'ARCHIVED' : org.status}
                        </span>
                      </td>
                      <td
                        className="py-3 px-4 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            title="View Full Details & All Logs Pop-Up"
                            onClick={() => setInspectOrg(org)}
                            className="p-1.5 rounded-lg border border-border bg-surface hover:bg-slate-100 text-slate-600 hover:text-navy"
                          >
                            <FileText className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            title="Edit Partner Organization"
                            onClick={() => openEditPartner(org)}
                            className="p-1.5 rounded-lg border border-border bg-surface hover:bg-brand-soft text-slate-600 hover:text-brand-ink"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            title="Manage Users, KYC & Retainers"
                            onClick={() => void openDossier(org)}
                            className="px-2.5 py-1.5 rounded-lg bg-brand text-white hover:bg-brand-hover text-[11px] font-bold"
                          >
                            Manage
                          </button>
                          {role === 'super_admin' && !org.isDeleted && (
                            <button
                              type="button"
                              title="Soft-Delete / Archive Partner"
                              onClick={() => void handleArchivePartner(org)}
                              className="p-1.5 rounded-lg border border-border bg-surface hover:bg-red-50 text-slate-600 hover:text-errorRed"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="px-4 py-3 border-t border-border flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <div className="flex items-center gap-3">
            <span>
              Page {page} of {totalPages} ({filtered.length} partners)
            </span>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showArchived}
                onChange={(e) => setShowArchived(e.target.checked)}
                className="w-3.5 h-3.5 accent-[var(--brand-primary)]"
              />
              <span>Show Archived</span>
            </label>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-border disabled:opacity-40"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Prev
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-border disabled:opacity-40"
            >
              Next <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* PARTNER DOSSIER RIGHT DRAWER — Full Control Without CLI */}
      <SideDrawer
        open={Boolean(selectedOrg)}
        onClose={() => setSelectedOrg(null)}
        title={selectedOrg?.org_name || ''}
        subtitle={selectedOrg ? `${selectedOrg.partner_code} • Org ID: ${selectedOrg.id}` : ''}
      >
        {selectedOrg && (
          <div className="space-y-5">
            {/* Top Quick Action Buttons */}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => openEditPartner(selectedOrg)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-surface hover:bg-slate-50 text-xs font-bold text-navy"
              >
                <Edit3 className="w-3.5 h-3.5 text-brand" />
                <span>Edit Partner</span>
              </button>
              <button
                type="button"
                onClick={() => setInspectOrg(selectedOrg)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-surface hover:bg-slate-50 text-xs font-bold text-navy"
              >
                <FileText className="w-3.5 h-3.5 text-brand" />
                <span>Full Details &amp; All Logs</span>
              </button>
              {role === 'super_admin' && !selectedOrg.isDeleted && (
                <button
                  type="button"
                  onClick={() => void handleArchivePartner(selectedOrg)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-xs font-bold text-red-700"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Archive Partner</span>
                </button>
              )}
            </div>

            {/* Account Status & Tier Switchers */}
            <div className="p-4 rounded-xl bg-slate-50 border border-border space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-navy">Account Status</span>
                <div className="flex items-center gap-1.5">
                  {(['ACTIVE', 'PAUSED', 'TERMINATED'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      disabled={busy || selectedOrg.status === st}
                      onClick={() => void handleStatusToggle(st)}
                      className={`px-2.5 py-1 rounded text-[11px] font-semibold border ${
                        selectedOrg.status === st
                          ? 'bg-navy text-white border-navy'
                          : 'bg-surface text-slate-600 border-border hover:bg-slate-100'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              {role === 'super_admin' && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border">
                  <span className="text-xs font-semibold text-slate-600">Tier Override (L3)</span>
                  <div className="flex items-center gap-1.5">
                    {(
                      [
                        { id: 'TIER1_INTRO_10', label: 'Tier 1 (10%)' },
                        { id: 'TIER2_COSELL_15', label: 'Tier 2 (15%)' },
                        { id: 'CLIENT_REF_10K', label: 'Client Ref' },
                      ] as const
                    ).map((tier) => (
                      <button
                        key={tier.id}
                        type="button"
                        disabled={busy || selectedOrg.current_tier === tier.id}
                        onClick={() => void handleTierOverride(tier.id)}
                        className={`px-2.5 py-1 rounded text-[11px] font-semibold border ${
                          selectedOrg.current_tier === tier.id
                            ? 'bg-brand text-white border-brand'
                            : 'bg-surface text-slate-600 border-border hover:bg-slate-100'
                        }`}
                      >
                        {tier.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Inline Partner Users Manager (Zero CLI!) */}
            <div className="p-4 rounded-xl border border-border bg-surface space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-navy">
                  <Users className="w-4 h-4 text-brand" />
                  <span>Partner Login Users ({orgUsers.length})</span>
                </div>
                <span className="text-[10.5px] font-semibold text-slate-500">
                  {adminApiReady ? '1-Click Auth + Claims Active' : 'Directory Mode'}
                </span>
              </div>

              {orgUsers.length > 0 && (
                <div className="space-y-2">
                  {orgUsers.map((u) => (
                    <div
                      key={u.id}
                      className="p-2.5 rounded-lg bg-slate-50 border border-border flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-navy truncate">{u.full_name}</p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {u.email} &bull; {u.role} &bull; {u.status}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          title="Send Password Reset Email"
                          onClick={async () => {
                            try {
                              await sendPasswordResetEmail(auth, u.email);
                              setFeedback({ type: 'ok', msg: `Password reset email sent to ${u.email}.` });
                            } catch (err: unknown) {
                              setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Reset failed.' });
                            }
                          }}
                          className="p-1.5 rounded border border-border bg-surface hover:bg-slate-100 text-slate-600"
                        >
                          <Mail className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title={u.status === 'SUSPENDED' ? 'Reactivate' : 'Suspend'}
                          onClick={() => void handleTogglePartnerUser(u)}
                          className="p-1.5 rounded border border-border bg-surface hover:bg-amber-50 text-slate-600 hover:text-amber-800"
                        >
                          <Ban className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Create Partner User Directly Inside Dossier */}
              <form onSubmit={handleCreatePartnerUser} className="pt-2 border-t border-border space-y-2.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  + Add &amp; Activate Login User for this Partner
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    required
                    value={newUserName}
                    onChange={(e) => setNewUserName(e.target.value)}
                    placeholder="Full Name *"
                    className="h-9 px-2.5 rounded-lg border border-border text-xs"
                  />
                  <input
                    type="email"
                    required
                    value={newUserEmail}
                    onChange={(e) => setNewUserEmail(e.target.value)}
                    placeholder="Login Email *"
                    className="h-9 px-2.5 rounded-lg border border-border text-xs"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <SearchableSelect
                    value={newUserRole}
                    onChange={(v) => setNewUserRole(v as PortalRole)}
                    options={PARTNER_ROLE_OPTIONS}
                    compact
                  />
                  <div className="relative">
                    <KeyRound className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required={adminApiReady}
                      value={newUserPwd}
                      onChange={(e) => setNewUserPwd(e.target.value)}
                      placeholder="Temp Password"
                      className="w-full h-9 pl-8 pr-8 rounded-lg border border-border text-xs font-mono"
                    />
                    <button
                      type="button"
                      title="Generate Password"
                      onClick={() => setNewUserPwd(genPassword())}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-brand"
                    >
                      <Wand2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-bold disabled:opacity-60"
                >
                  {busy ? 'Provisioning User...' : 'Create User & Mint Access Immediately'}
                </button>
              </form>
            </div>

            {/* KYC & Banking Vault (Finance / Founder CRUD) */}
            {isFinanceOrFounder ? (
              <div className="p-4 rounded-xl border border-border space-y-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-bold text-navy">
                    <ShieldCheck className="w-4 h-4 text-brand" />
                    <span>KYC &amp; Banking Vault (Finance / Founder)</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingKyc((e) => !e)}
                    className="text-xs font-bold text-brand hover:underline"
                  >
                    {editingKyc ? 'Cancel' : orgKyc ? 'Edit KYC' : '+ Add KYC'}
                  </button>
                </div>

                {editingKyc ? (
                  <form onSubmit={handleSaveKycVault} className="space-y-2.5">
                    <input
                      type="text"
                      required
                      value={kycLegalName}
                      onChange={(e) => setKycLegalName(e.target.value)}
                      placeholder="Legal Entity Name *"
                      className="w-full h-9 px-2.5 rounded-lg border border-border text-xs"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        required
                        value={kycPan}
                        onChange={(e) => setKycPan(e.target.value.toUpperCase())}
                        placeholder="PAN Number *"
                        className="h-9 px-2.5 rounded-lg border border-border text-xs font-mono uppercase"
                      />
                      <input
                        type="text"
                        value={kycGstin}
                        onChange={(e) => setKycGstin(e.target.value.toUpperCase())}
                        placeholder="GSTIN (Optional)"
                        className="h-9 px-2.5 rounded-lg border border-border text-xs font-mono uppercase"
                      />
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <input
                        type="text"
                        required
                        value={kycBankName}
                        onChange={(e) => setKycBankName(e.target.value)}
                        placeholder="Bank Name"
                        className="h-9 px-2.5 rounded-lg border border-border text-xs"
                      />
                      <input
                        type="text"
                        required
                        value={kycAccMasked}
                        onChange={(e) => setKycAccMasked(e.target.value)}
                        placeholder="XXXXXX4821"
                        className="h-9 px-2.5 rounded-lg border border-border text-xs font-mono"
                      />
                      <input
                        type="text"
                        required
                        value={kycIfsc}
                        onChange={(e) => setKycIfsc(e.target.value.toUpperCase())}
                        placeholder="IFSC Code"
                        className="h-9 px-2.5 rounded-lg border border-border text-xs font-mono uppercase"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <SearchableSelect
                        value={kycTdsSection}
                        onChange={(v) => {
                          const s = v as PartnerPrivateDoc['tds_section'];
                          setKycTdsSection(s);
                          setKycTdsRate(s === '194J' ? 10 : s === '194H' ? 5 : 0);
                        }}
                        options={TDS_OPTIONS}
                        compact
                      />
                      <input
                        type="number"
                        step={0.5}
                        min={0}
                        max={20}
                        value={kycTdsRate}
                        onChange={(e) => setKycTdsRate(Number(e.target.value))}
                        placeholder="TDS %"
                        className="h-9 px-2.5 rounded-lg border border-border text-xs"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={busy}
                      className="w-full py-2 rounded-lg bg-navy text-white text-xs font-bold"
                    >
                      Save &amp; Mark KYC Verified
                    </button>
                  </form>
                ) : orgKyc ? (
                  <>
                    <p>
                      Legal Name: <strong>{orgKyc.legal_entity_name}</strong> | PAN:{' '}
                      <span className="font-mono font-semibold">{orgKyc.pan_number}</span>
                    </p>
                    <p>
                      Bank: {orgKyc.bank_name} ({orgKyc.bank_ifsc}) &bull;{' '}
                      <span className="font-mono">{orgKyc.bank_account_no_masked}</span>
                    </p>
                    <p>
                      TDS Section: <strong>{orgKyc.tds_section}</strong> ({orgKyc.tds_rate_pct}%)
                    </p>
                  </>
                ) : (
                  <p className="text-slate-500">No KYC vault record submitted yet.</p>
                )}
              </div>
            ) : (
              <div className="p-3 rounded-lg bg-slate-50 border border-border text-xs text-slate-500">
                Banking vault hidden for Partner Ops role. KYC Compliance State:{' '}
                <strong>{selectedOrg.kyc_status}</strong>.
              </div>
            )}

            {/* Active Retainers & 1-Click Mark Month Paid */}
            {isFinanceOrFounder && (
              <div className="space-y-3">
                <div className="flex items-center gap-1.5 text-xs font-bold text-navy">
                  <IndianRupee className="w-4 h-4 text-brand" />
                  <span>Active Retainers &amp; 1-Click Mark Month Paid (12m Cap Enforced)</span>
                </div>

                {orgRetainers.map((ret) => {
                  const capped = ret.months_paid_count >= 12 || ret.status === 'CAP_COMPLETED';
                  return (
                    <div
                      key={ret.id}
                      className="p-3.5 rounded-xl border border-border bg-surface flex flex-wrap items-center justify-between gap-2"
                    >
                      <div>
                        <p className="text-xs font-bold text-navy">
                          {ret.client_display_name} ({ret.retainer_code})
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {formatINR(ret.base_monthly_retainer_inr)}/mo ex-GST &bull;{' '}
                          {ret.commission_pct_locked}% &bull; Paid: {ret.months_paid_count}/12
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busy || capped}
                        onClick={() => void handleMarkMonthPaid(ret)}
                        className="px-3 py-1.5 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold disabled:bg-slate-200 disabled:text-slate-500"
                      >
                        {capped
                          ? 'M12 Cap Complete (M13+ INR 0)'
                          : `Mark M${ret.months_paid_count + 1} Paid`}
                      </button>
                    </div>
                  );
                })}

                <form
                  onSubmit={handleCreateRetainer}
                  className="p-3.5 rounded-xl bg-slate-50 border border-border space-y-2.5"
                >
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Register Converted Client Retainer
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      required
                      value={newClientAlias}
                      onChange={(e) => setNewClientAlias(e.target.value)}
                      placeholder="Client Alias (e.g., Mumbai Jewellers)"
                      className="px-2.5 py-2 rounded-lg border border-border bg-surface text-xs"
                    />
                    <input
                      type="number"
                      required
                      min={15000}
                      step={5000}
                      value={newRetainerBase}
                      onChange={(e) => setNewRetainerBase(Number(e.target.value))}
                      className="px-2.5 py-2 rounded-lg border border-border bg-surface text-xs"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-3 py-1.5 rounded-lg bg-navy text-white text-xs font-semibold"
                  >
                    + Add Retainer (Awaiting M1)
                  </button>
                </form>
              </div>
            )}
          </div>
        )}
      </SideDrawer>

      {/* ONBOARD / EDIT PARTNER DRAWER */}
      <SideDrawer
        open={partnerFormOpen}
        onClose={() => setPartnerFormOpen(false)}
        title={editingPartner ? `Edit Partner: ${editingPartner.org_name}` : 'Onboard New Partner Organization'}
        subtitle={
          editingPartner
            ? `Partner Code: ${editingPartner.partner_code}`
            : 'Create organization + optionally provision active login in 1 click'
        }
      >
        <form onSubmit={handleSavePartner} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Partner Organization Name *
            </label>
            <input
              type="text"
              required
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-border text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Primary Contact *
              </label>
              <input
                type="text"
                required
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-border text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">City *</label>
              <input
                type="text"
                required
                value={orgCity}
                onChange={(e) => setOrgCity(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-border text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Email *</label>
              <input
                type="email"
                required
                value={orgEmail}
                onChange={(e) => setOrgEmail(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-border text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Phone *</label>
              <input
                type="tel"
                required
                value={orgPhone}
                onChange={(e) => setOrgPhone(e.target.value)}
                placeholder="9876543210"
                className="w-full h-10 px-3 rounded-lg border border-border text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <SearchableSelect
              label="Partner Type"
              value={orgType}
              onChange={(v) => setOrgType(v as PartnerOrgDoc['partner_type'])}
              options={PARTNER_TYPE_OPTIONS}
            />
            <SearchableSelect
              label="Commission Tier"
              value={orgTier}
              onChange={(v) => setOrgTier(v as PartnerTier)}
              options={TIER_OPTIONS}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <SearchableSelect
              label="Account Status"
              value={orgStatus}
              onChange={(v) => setOrgStatus(v as PartnerOrgDoc['status'])}
              options={STATUS_OPTIONS}
            />
            <SearchableSelect
              label="KYC Status"
              value={orgKycStatus}
              onChange={(v) => setOrgKycStatus(v as PartnerOrgDoc['kyc_status'])}
              options={KYC_OPTIONS}
            />
          </div>

          {!editingPartner && adminApiReady && role === 'super_admin' && (
            <div className="p-3.5 rounded-xl bg-brand-soft/60 border border-brand/25 space-y-2.5">
              <label className="flex items-center gap-2 text-xs font-bold text-brand-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={alsoCreateLogin}
                  onChange={(e) => setAlsoCreateLogin(e.target.checked)}
                  className="w-4 h-4 accent-[var(--brand-primary)]"
                />
                <span>Also create Partner Admin login &amp; mint JWT claims immediately</span>
              </label>

              {alsoCreateLogin && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Temporary Login Password
                  </label>
                  <input
                    type="text"
                    required
                    minLength={6}
                    value={initialAdminPwd}
                    onChange={(e) => setInitialAdminPwd(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-border bg-surface text-xs font-mono"
                  />
                </div>
              )}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 rounded-xl bg-brand hover:bg-brand-hover text-white text-sm font-bold disabled:opacity-60"
          >
            {busy
              ? 'Saving...'
              : editingPartner
                ? 'Save Partner Changes'
                : 'Create Partner Organization'}
          </button>
        </form>
      </SideDrawer>

      {/* UNIVERSAL DETAILS + ALL FORENSIC LOGS POP-UP MODAL */}
      <RecordDetailModal
        open={Boolean(inspectOrg)}
        onClose={() => setInspectOrg(null)}
        title={inspectOrg?.org_name || ''}
        subtitle={inspectOrg ? `${inspectOrg.partner_code} • ${inspectOrg.email}` : ''}
        badgeText={inspectOrg?.status}
        logTargetDocId={inspectOrg?.id}
        logPartnerOrgId={inspectOrg?.id}
        fields={
          inspectOrg
            ? [
                { label: 'Organization ID', value: inspectOrg.id, mono: true },
                { label: 'Partner Code', value: inspectOrg.partner_code, mono: true },
                { label: 'Primary Contact', value: inspectOrg.primary_contact_name },
                { label: 'Email', value: inspectOrg.email },
                { label: 'Phone (+91)', value: inspectOrg.phone_e164, mono: true },
                { label: 'City', value: inspectOrg.city },
                { label: 'Partner Classification', value: inspectOrg.partner_type },
                { label: 'Current Tier & Rate', value: `${inspectOrg.current_tier} (${inspectOrg.commission_rate_pct}%)` },
                { label: 'KYC Status', value: inspectOrg.kyc_status },
                { label: 'Payout Freeze', value: inspectOrg.payout_freeze ? 'FROZEN (Re-Verify)' : 'Clear' },
                { label: 'Quality Score', value: `${inspectOrg.quality_score_pct ?? 100}%` },
                { label: 'Agreement Version', value: inspectOrg.agreement_version },
                { label: 'Total Earned (Ex-GST)', value: formatINR(inspectOrg.total_earned_inr || 0) },
                { label: 'Total Paid', value: formatINR(inspectOrg.total_paid_inr || 0) },
                { label: 'Onboarded At (IST)', value: formatDateTimeIST(inspectOrg.createdAt) },
                { label: 'Last Updated (IST)', value: formatDateTimeIST(inspectOrg.updatedAt) },
              ]
            : []
        }
        footerActions={
          inspectOrg && (
            <>
              <button
                type="button"
                onClick={() => {
                  const target = inspectOrg;
                  setInspectOrg(null);
                  openEditPartner(target);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-brand text-white text-xs font-bold hover:bg-brand-hover"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Edit Partner</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = inspectOrg;
                  setInspectOrg(null);
                  void openDossier(target);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-navy text-white text-xs font-bold hover:bg-slate-800"
              >
                <span>Open Management Drawer</span>
              </button>
            </>
          )
        }
      />
    </AppShell>
  );
}
