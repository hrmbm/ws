-- HR&GA Workspace Migration v13
-- Adds screening_date column on cv_screenings and updates uniqueness to (position, source, screening_date)
-- so CV Screening counts can be tracked and filtered by date range.

BEGIN;

ALTER TABLE public.cv_screenings
  ADD COLUMN IF NOT EXISTS screening_date date DEFAULT current_date NOT NULL;

UPDATE public.cv_screenings
SET screening_date = coalesce(screening_date, updated_at::date, created_at::date, current_date)
WHERE screening_date IS NULL;

ALTER TABLE public.cv_screenings
  DROP CONSTRAINT IF EXISTS cv_screenings_position_source_unique;

ALTER TABLE public.cv_screenings
  DROP CONSTRAINT IF EXISTS cv_screenings_source_key;

DROP INDEX IF EXISTS public.cv_screenings_source_key;

ALTER TABLE public.cv_screenings
  DROP CONSTRAINT IF EXISTS cv_screenings_position_source_date_unique;

ALTER TABLE public.cv_screenings
  ADD CONSTRAINT cv_screenings_position_source_date_unique UNIQUE ("position", source, screening_date);

CREATE INDEX IF NOT EXISTS cv_screenings_date_idx
  ON public.cv_screenings (screening_date DESC, "position");

COMMIT;
