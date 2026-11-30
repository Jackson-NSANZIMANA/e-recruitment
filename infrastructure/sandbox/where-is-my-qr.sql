-- Where is my QR? One row per application in the sandbox, with the check it is waiting on.
-- Read-only; processing codes and statuses only (no name, ID number, date of birth or phone).
-- Run: docker exec -i usrp-postgres psql -U usrp_admin -d usrp_sandbox < infrastructure/sandbox/where-is-my-qr.sql

SELECT agency, processing_code, category, status, age, academic, criminal, venue, has_qr,
  CASE
    WHEN status IN ('REJECTED','WITHDRAWN','WALK_IN_REJECTED') THEN 'closed: no QR'
    WHEN has_qr THEN 'QR issued'
    WHEN status = 'DOCUMENT_REVIEW_GREEN' THEN 'cleared, NO SLOT: no exam session in the home district, or the venue is full'
    WHEN age = 'PENDING' THEN 'waiting for the age check'
    WHEN academic = 'PENDING' THEN 'waiting for NESA/HEC (or a correctable academic answer)'
    WHEN criminal = 'PENDING' THEN 'waiting for the certificate number (documents page)'
    WHEN criminal = 'UNDER_REVIEW' THEN 'officer review of the criminal check'
    ELSE 'see status'
  END AS waiting_on
FROM (
  SELECT 'RDF' AS agency, processing_code, category::text AS category, status::text AS status,
         age_eligibility_status::text AS age, academic_status::text AS academic,
         criminal_clearance_status::text AS criminal, assigned_venue_name AS venue,
         qr_signed_token IS NOT NULL AS has_qr FROM rdf_ops.applications
  UNION ALL
  SELECT 'RNP', processing_code, category::text, status::text, age_eligibility_status::text, academic_status::text,
         criminal_clearance_status::text, assigned_venue_name, qr_signed_token IS NOT NULL FROM rnp_ops.applications
  UNION ALL
  SELECT 'RCS', processing_code, category::text, status::text, age_eligibility_status::text, academic_status::text,
         criminal_clearance_status::text, assigned_venue_name, qr_signed_token IS NOT NULL FROM rcs_ops.applications
) a
ORDER BY agency, processing_code;
