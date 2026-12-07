# 6709618190
Project for tesing DTI 300
## ER Diagram
```mermaid
erDiagram
    users ||--o{ borrow_records : "borrows"
    equipment ||--o{ borrow_records : "is borrowed in"

    users {
        int id PK
        varchar email UK "NOT NULL, not empty"
        text password_hash "NOT NULL"
        varchar name "NOT NULL"
        varchar role "member or admin"
        timestamptz created_at
    }

    equipment {
        int id PK
        varchar name "NOT NULL, not empty"
        varchar category
        int total_qty "NOT NULL"
        int available_qty "0 <= available_qty <= total_qty"
        timestamptz created_at
    }

    borrow_records {
        int id PK
        int user_id FK "references users.id"
        int equipment_id FK "references equipment.id"
        timestamptz borrowed_at
        date due_date "NOT NULL"
        timestamptz returned_at "NULL until returned"
        varchar status "borrowed or returned"
    }
```