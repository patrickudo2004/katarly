import { describe, it, expect } from 'vitest';
import {
  getAvailabilitySlotKey,
  computeSmartRotaDraft,
  SmartRotaService,
  SmartRotaVolunteer,
} from '../convex/smartRotaLogic';

const makeDate = (year: number, month: number, day: number, hour: number) =>
  new Date(year, month - 1, day, hour, 0, 0, 0).getTime();

describe('Smart Rota Auto-Fill Engine', () => {
  it('maps timestamps accurately to AvailabilityMatrix slot keys', () => {
    // March 2026: Sun 1 (w1), Sun 8 (w2), Wed 18 (w3), Sun 29 (w4 - capped from 5th week)
    expect(getAvailabilitySlotKey(makeDate(2026, 3, 1, 9)).key).toBe('w1_sun_am');
    expect(getAvailabilitySlotKey(makeDate(2026, 3, 8, 17)).key).toBe('w2_sun_pm');
    expect(getAvailabilitySlotKey(makeDate(2026, 3, 18, 19)).key).toBe('w3_midweek');
    expect(getAvailabilitySlotKey(makeDate(2026, 3, 29, 10)).key).toBe('w4_sun_am');
  });

  it('respects volunteer availability rhythms and balances shifts fairly', () => {
    const services: SmartRotaService[] = [
      { _id: 'svc1', name: 'Sunday 1 AM', startTime: makeDate(2026, 3, 1, 9), endTime: makeDate(2026, 3, 1, 11) },
      { _id: 'svc2', name: 'Sunday 2 AM', startTime: makeDate(2026, 3, 8, 9), endTime: makeDate(2026, 3, 8, 11) },
      { _id: 'svc3', name: 'Sunday 3 AM', startTime: makeDate(2026, 3, 15, 9), endTime: makeDate(2026, 3, 15, 11) },
      { _id: 'svc4', name: 'Sunday 4 AM', startTime: makeDate(2026, 3, 22, 9), endTime: makeDate(2026, 3, 22, 11) },
    ];

    const volunteers: SmartRotaVolunteer[] = [
      {
        _id: 'u1',
        name: 'Alice (1st & 3rd)',
        departmentId: 'dept1',
        role: 'Volunteer',
        availability: { w1_sun_am: true, w2_sun_am: false, w3_sun_am: true, w4_sun_am: false },
      },
      {
        _id: 'u2',
        name: 'Bob (2nd & 4th)',
        departmentId: 'dept1',
        role: 'Volunteer',
        availability: { w1_sun_am: false, w2_sun_am: true, w3_sun_am: false, w4_sun_am: true },
      },
    ];

    const draft = computeSmartRotaDraft({
      services,
      volunteers,
      existingRotas: [],
      approvedTimeOff: [],
      borrowAssignments: [],
      options: {
        mode: 'generate_slots',
        roleTemplates: ['Lead Usher'],
        departmentId: 'dept1',
        departmentName: 'Ushering',
        requiresSafeguarding: false,
        respectAvailability: true,
        allowUnsetAvailability: false,
        respectBurnoutLimits: true,
        maxShiftsPerMonth: 8,
        maxConsecutiveSundays: 4,
        includeBorrowed: true,
        monthStart: makeDate(2026, 3, 1, 0),
        monthEnd: makeDate(2026, 3, 31, 23),
      },
    });

    expect(draft.stats.filledCount).toBe(4);
    expect(draft.stats.unfilledCount).toBe(0);
    expect(draft.stats.availabilityMatchCount).toBe(4);
    expect(draft.proposals.map((p) => p.userId)).toEqual(['u1', 'u2', 'u1', 'u2']);
  });

  it('blocks volunteers who lack DBS clearance, are on approved leave, or are double-booked', () => {
    const svcTime = makeDate(2026, 3, 1, 9);
    const services: SmartRotaService[] = [
      { _id: 'svc1', name: 'Kids Church', startTime: svcTime, endTime: makeDate(2026, 3, 1, 11) },
    ];

    const volunteers: SmartRotaVolunteer[] = [
      {
        _id: 'u_no_dbs',
        name: 'No DBS',
        departmentId: 'kids',
        role: 'Volunteer',
        availability: { w1_sun_am: true },
      },
      {
        _id: 'u_on_leave',
        name: 'On Leave',
        departmentId: 'kids',
        role: 'Volunteer',
        safeguardingExpiry: makeDate(2027, 1, 1, 0),
        availability: { w1_sun_am: true },
      },
      {
        _id: 'u_busy',
        name: 'Already Scheduled',
        departmentId: 'kids',
        role: 'Volunteer',
        safeguardingExpiry: makeDate(2027, 1, 1, 0),
        availability: { w1_sun_am: true },
      },
      {
        _id: 'u_valid',
        name: 'Cleared Steward',
        departmentId: 'kids',
        role: 'Volunteer',
        safeguardingExpiry: makeDate(2027, 1, 1, 0),
        availability: { w1_sun_am: true },
      },
    ];

    const draft = computeSmartRotaDraft({
      services,
      volunteers,
      existingRotas: [
        {
          _id: 'r_existing',
          serviceId: 'svc1',
          serviceStartTime: svcTime,
          userId: 'u_busy',
          departmentId: 'choir',
          role: 'Vocals',
          status: 'Confirmed',
        },
      ],
      approvedTimeOff: [
        {
          userId: 'u_on_leave',
          startDate: makeDate(2026, 2, 28, 0),
          endDate: makeDate(2026, 3, 3, 23),
        },
      ],
      borrowAssignments: [],
      options: {
        mode: 'generate_slots',
        roleTemplates: ['Teacher', 'Helper'],
        departmentId: 'kids',
        departmentName: "Children's Ministry",
        requiresSafeguarding: true,
        respectAvailability: true,
        allowUnsetAvailability: true,
        respectBurnoutLimits: true,
        maxShiftsPerMonth: 8,
        maxConsecutiveSundays: 4,
        includeBorrowed: false,
        monthStart: makeDate(2026, 3, 1, 0),
        monthEnd: makeDate(2026, 3, 31, 23),
      },
    });

    expect(draft.proposals).toHaveLength(1);
    expect(draft.proposals[0].userId).toBe('u_valid');
    expect(draft.unfilled).toHaveLength(1);
    expect(draft.unfilled[0].reason).toContain('lacking DBS clearance');
    expect(draft.unfilled[0].reason).toContain('on approved leave');
  });

  it('enforces burnout monthly shift limits and uses active borrowed stewards when enabled', () => {
    const services: SmartRotaService[] = [
      { _id: 'svc1', name: 'Sun 1', startTime: makeDate(2026, 3, 1, 9), endTime: makeDate(2026, 3, 1, 11) },
      { _id: 'svc2', name: 'Sun 2', startTime: makeDate(2026, 3, 8, 9), endTime: makeDate(2026, 3, 8, 11) },
    ];

    const volunteers: SmartRotaVolunteer[] = [
      {
        _id: 'u_home',
        name: 'Home Steward',
        departmentId: 'media',
        role: 'Volunteer',
        availability: { w1_sun_am: true, w2_sun_am: true },
      },
      {
        _id: 'u_borrowed',
        name: 'Borrowed Helper',
        departmentId: 'hospitality',
        role: 'Volunteer',
        availability: { w1_sun_am: true, w2_sun_am: true },
      },
    ];

    const draft = computeSmartRotaDraft({
      services,
      volunteers,
      existingRotas: [],
      approvedTimeOff: [],
      borrowAssignments: [
        {
          userId: 'u_borrowed',
          targetDeptId: 'media',
          startDate: makeDate(2026, 3, 1, 0),
          endDate: makeDate(2026, 3, 31, 23),
        },
      ],
      options: {
        mode: 'generate_slots',
        roleTemplates: ['Camera Op'],
        departmentId: 'media',
        departmentName: 'Media',
        requiresSafeguarding: false,
        respectAvailability: true,
        allowUnsetAvailability: true,
        respectBurnoutLimits: true,
        maxShiftsPerMonth: 1, // Home steward capped after 1 shift!
        maxConsecutiveSundays: 4,
        includeBorrowed: true,
        monthStart: makeDate(2026, 3, 1, 0),
        monthEnd: makeDate(2026, 3, 31, 23),
      },
    });

    expect(draft.proposals).toHaveLength(2);
    expect(draft.proposals[0].userId).toBe('u_home');
    expect(draft.proposals[1].userId).toBe('u_borrowed');
    expect(draft.proposals[1].isBorrowed).toBe(true);
    expect(draft.stats.borrowedUsedCount).toBe(1);
  });

  it('fills only existing unassigned open slots when in fill_open mode', () => {
    const svcTime = makeDate(2026, 3, 1, 9);
    const draft = computeSmartRotaDraft({
      services: [{ _id: 'svc1', name: 'Sun 1', startTime: svcTime, endTime: makeDate(2026, 3, 1, 11) }],
      volunteers: [
        { _id: 'u1', name: 'Grace', departmentId: 'choir', role: 'Volunteer', availability: { w1_sun_am: true } },
      ],
      existingRotas: [
        {
          _id: 'open_rota_1',
          serviceId: 'svc1',
          serviceStartTime: svcTime,
          userId: undefined,
          departmentId: 'choir',
          role: 'Alto Lead',
          status: 'Pending',
        },
      ],
      approvedTimeOff: [],
      borrowAssignments: [],
      options: {
        mode: 'fill_open',
        roleTemplates: [],
        departmentId: 'choir',
        departmentName: 'Choir',
        requiresSafeguarding: false,
        respectAvailability: true,
        allowUnsetAvailability: true,
        respectBurnoutLimits: true,
        maxShiftsPerMonth: 8,
        maxConsecutiveSundays: 4,
        includeBorrowed: true,
        monthStart: makeDate(2026, 3, 1, 0),
        monthEnd: makeDate(2026, 3, 31, 23),
      },
    });

    expect(draft.proposals).toHaveLength(1);
    expect(draft.proposals[0].rotaId).toBe('open_rota_1');
    expect(draft.proposals[0].role).toBe('Alto Lead');
    expect(draft.proposals[0].userId).toBe('u1');
  });
});
