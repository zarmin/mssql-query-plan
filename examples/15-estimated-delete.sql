-- title: Estimated plan (DELETE, not executed)
-- description: Captured with SET SHOWPLAN_XML ON, so the statement is only compiled. No actual row counts or timings in this one.
-- plan: estimated
DELETE ol
FROM dbo.OrderLines AS ol
JOIN dbo.Orders AS o ON o.OrderId = ol.OrderId
WHERE o.Status = 'Cancelled'
  AND o.OrderDate < '2023-01-01'
  AND NOT EXISTS (SELECT 1 FROM dbo.Payments AS pay WHERE pay.OrderId = o.OrderId);
