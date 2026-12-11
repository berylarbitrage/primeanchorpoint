-- 客户门户里的捐卵者库：家庭收藏的捐卵者（同一家庭的成员共用一份收藏），员工在"捐献者目录"里能看到谁收藏了谁
CREATE TABLE client_donor_favorites (
  client_id   bigint NOT NULL REFERENCES clients(id),
  donor_id    bigint NOT NULL REFERENCES donors(id),
  added_by    bigint REFERENCES client_people(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, donor_id)
);
CREATE INDEX client_donor_favorites_donor_idx ON client_donor_favorites(donor_id);
