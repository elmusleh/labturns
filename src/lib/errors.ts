/** Maps database rule codes (raised in SQL) to plain-English messages. */
const MESSAGES: Record<string, string> = {
  not_authenticated: "Please sign in again.",
  invalid_kind: "Choose whether you book for a team or join alone.",
  turn_not_found: "That turn no longer exists. Pick another one.",
  session_cancelled: "This session was cancelled. Pick another day.",
  kit_unavailable: "This kit is out of service. Pick another kit.",
  turn_started: "This turn has already ended. Pick a later time.",
  turn_ended: "This time has already ended. Pick a later time.",
  turn_ending_soon: "This turn ends in less than 15 minutes. Pick a later time.",
  lab_mismatch: "This kit is not used for that lab.",
  invalid_seats: "Choose between 1 and 5 seats.",
  already_booked_lab: "You already have an upcoming booking for this lab. Cancel it first if you want a different turn.",
  already_booked_hardware: "You already have an upcoming booking on this hardware. Free it first (My bookings) if you want a different time.",
  booking_limit: "You have reached the most upcoming bookings allowed at once. Free one in My bookings, or book again after your next visit.",
  booking_too_early: "Bookings for this session aren't open yet. Check the opening date on the schedule and come back closer to the session.",
  group_other_hardware: "That group already uses other hardware. Pick an empty group or one with your hardware.",
  hardware_unavailable: "All units of this hardware are in use at that time. Pick another time or another group.",
  group_not_found: "That group doesn't exist at this time. Pick a letter from the list.",
  overlapping_booking: "You already have a booking at that time. To switch, open it in My bookings and choose Change time or group.",
  turn_closed: "The team on this turn closed it. Pick a turn with open seats.",
  not_enough_seats: "Not enough free seats on one unit at that time. Choose fewer seats or another time.",
  slot_full: "No unit of this hardware has free seats at that time. Pick another time or join the waitlist.",
  room_full: "The room is full at that time. Pick another time, or walk in later.",
  booking_not_found: "That booking was not found or is already cancelled.",
  same_group: "Choose a different group to move this booking to.",
  cannot_claim_own: "This is already your own booking.",
  no_claimable_seat: "All extra seats from this link have already been claimed.",
  solo_cannot_change: "A single seat can't be resized. Cancel it and book for your team instead.",
  admin_only: "Only admins can do that.",
  project_closed: "Bookings are currently paused for this lab.",
  project_code_taken: "That lab URL code is already used (or was used before) by another lab. Pick a different one.",
  project_not_found: "No lab has that code. Check the code shared for your course (it looks like rob-101-f26), type demo to launch a sandbox lab, or paste the whole link.",
  project_limit_reached: "You already have 3 active labs. Delete an unused lab in its Admin → Settings → Danger zone before creating another.",
  invalid_template: "That template file could not be imported. Export a fresh .json template from a lab's Admin → Settings and try again.",
  open_rate_limited: "Too many lab code attempts from this network. Wait a few minutes and try again.",
  create_rate_limited: "Too many labs created recently. Wait a while and try again.",
  sandbox_rate_limited: "You've created several sandbox labs in the last 24 hours. Wait a while before creating another.",
  confirm_code_mismatch: "Confirmation text did not match. Type the exact value shown to confirm.",
  default_project: "This lab could not be deleted.",
  invalid_project: "Check the lab details: a name and a valid URL code are required.",
  rate_limited: "Too many sign-in requests for this address. Wait a while and try again, or simply walk in.",
  email_limit:
    "The sign-in email service is busy. If an email already reached you, use it: it still works. Otherwise try again in a few minutes.",
  wait_cooldown: "A sign-in email is already on its way. Wait for the timer before asking for a new one.",
  captcha_required: "Please complete the \"I'm human\" check and try again.",
  captcha_setup: "Sign-in is briefly unavailable because of a setup problem on our side. Please try again later, or simply walk in.",
  domain_not_allowed: "This lab only accepts bookings from its allowed email domains. Sign in with a matching email address.",
  invalid_email: "Enter a valid email address.",
  invalid_project_code: "The lab URL code must be 3–40 lowercase letters, digits and hyphens (e.g. rob-101-f26), and not a reserved word such as admin, demo, or login.",
  invalid_code: "That code is wrong or has expired. Request a new one.",
  link_invalid:
    "This link didn't work. A link only works in the browser where you asked for it, and only the newest email counts. Request a new one below.",
  kit_has_bookings: "This kit has bookings. Switch it off instead of deleting it.",
  session_has_bookings: "This session has active bookings. Cancel the session instead.",
  session_times: "The end time must be after the start time.",
  recurrence_end_before_start: "The repeat end date must be on or after the first session date.",
  session_after_delete_date: "This session date is after the lab's personal data deletion date. Extend 'Delete personal data after' (or switch to Rolling retention) in Settings first.",
  recurrence_after_delete_date: "The repeat end date is after the lab's personal data deletion date. Pick an earlier end date, or extend 'Delete personal data after' in Settings first.",
  delete_after_before_sessions: "Cannot set 'Delete personal data after' earlier than an existing upcoming session. Cancel or remove those sessions first, pick a later date, or switch to Rolling retention.",
  delete_project_before_data: "'Delete lab after' must be on or after 'Delete personal data after'.",
  last_admin: "Could not remove: at least one admin must remain.",
  unknown: "Something went wrong. Try again, or walk in — the lab is open to everyone.",
};

export function messageFor(code: string | null | undefined): string {
  if (!code) return MESSAGES.unknown;
  return MESSAGES[code] ?? MESSAGES.unknown;
}

/** Extracts our rule code from a Postgres error message, if present. */
export function ruleCode(error: { message?: string } | null | undefined): string {
  const msg = error?.message ?? "";
  const match = Object.keys(MESSAGES).find((k) => msg === k || msg.includes(k));
  return match ?? "unknown";
}

export const SUCCESS: Record<string, string> = {
  code_sent: "New email sent. Only the newest code or link works now.",
  moved: "Booking moved. Your old place is free for others now.",
  admin_moved: "Booking moved to the new group. If it belongs to a student, they were notified by email.",
  booked: "Your booking is confirmed. No instant confirmation email is sent — you'll receive a reminder email the day before, and you can add it to your calendar or view it anytime in My bookings.",
  claimed: "Seat claimed and confirmed. No instant confirmation email is sent — you'll receive a reminder email the day before, and you can manage, move, or cancel it independently.",
  updated: "Booking updated.",
  cancelled: "Booking cancelled. The seat is free for others.",
  waitlisted: "You're on the waitlist. We'll email you if a seat frees up.",
  unwaitlisted: "Removed from the waitlist.",
  walkin: "Saved. Thanks, that helps us plan capacity.",
  saved: "Saved.",
  hardware_deleted: "Hardware deleted.",
  series_created: "Recurring schedule created and upcoming sessions added.",
  series_paused: "Recurring schedule paused. Existing sessions stay on the schedule.",
  series_resumed: "Recurring schedule resumed and upcoming sessions topped up.",
  series_stopped: "Recurring schedule stopped.",
  project_removed: "Removed from Your projects. Your bookings are unchanged; open the project again to add it back.",
  project_archived: "Project archived: closed for booking and no longer listed for students (its link still shows the schedule read-only). Restore it from the Archived tab.",
  project_restored: "Project restored.",
  project_deleted: "Project deleted with all its sessions, hardware and bookings.",
  sandbox_created: "Your private sandbox lab is ready! Explore it as a user or admin — it auto-deletes after 7 days (adjustable in Admin → Settings).",
  template_imported: "Lab imported from template as a Draft. Review the settings, hardware, and sessions, then switch it to Open when ready.",
  project_created: "Project created as a Draft. Finish the details below, add hardware and sessions, then set the status to Open.",
  signedout: "You're signed out.",
  account_deleted: "Your account and all personal data have been permanently deleted.",
};
