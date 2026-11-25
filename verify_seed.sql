WITH jobs_per_bike AS (
    SELECT b.bike_id,
           count(j.job_id) AS jobs,
           count(DISTINCT j.mechanic_id) AS mechanics
    FROM bikes AS b
    LEFT JOIN maintenance_jobs AS j ON j.bike_id = b.bike_id
    WHERE starts_with(b.asset_tag, :'run_id' || '-')
    GROUP BY b.bike_id
)
SELECT count(*) AS bikes,
       coalesce(sum(jobs), 0) AS maintenance_jobs,
       count(*) FILTER (WHERE jobs <> 3 OR mechanics <> 3) AS invalid_bikes
FROM jobs_per_bike;
