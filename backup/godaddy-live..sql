-- Database export
-- Generated: 2026-11-29T15:25:20.860Z
-- Tables: 17

SET FOREIGN_KEY_CHECKS = 0;

-- Table: attendance
DROP TABLE IF EXISTS `attendance`;
CREATE TABLE `attendance` (
  `id` int NOT NULL AUTO_INCREMENT,
  `employee_id` int NOT NULL,
  `attendance_date` date NOT NULL,
  `status` varchar(20) NOT NULL,
  `is_late` tinyint(1) NOT NULL DEFAULT '0',
  `late_time` time DEFAULT NULL,
  `marked_by` int DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `unique_employee_attendance` (`employee_id`,`attendance_date`),
  KEY `fk_attendance_marked_by` (`marked_by`),
  CONSTRAINT `fk_attendance_employee` FOREIGN KEY (`employee_id`) REFERENCES `employees` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_attendance_marked_by` FOREIGN KEY (`marked_by`) REFERENCES `users` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB AUTO_INCREMENT=42 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT INTO `attendance` (`id`, `employee_id`, `attendance_date`, `status`, `is_late`, `late_time`, `marked_by`, `created_at`, `updated_at`) VALUES
(32, 10, '2026-11-23 00:00:00', 'present', 0, NULL, 10, '2026-11-23 06:21:15', '2026-11-23 06:21:15'),
(33, 9, '2026-11-23 00:00:00', 'present', 0, NULL, 10, '2026-11-23 06:21:16', '2026-11-23 06:21:16'),
(34, 8, '2026-11-23 00:00:00', 'present', 0, NULL, 10, '2026-11-23 06:21:17', '2026-11-23 06:21:17');

-- Table: departments
DROP TABLE IF EXISTS `departments`;
CREATE TABLE `departments` (
  `id` int NOT NULL AUTO_INCREMENT,
  `name` varchar(100) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `name` (`name`)
) ENGINE=InnoDB AUTO_INCREMENT=7 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT INTO `departments` (`id`, `name`) VALUES
(2, 'Finance'),
(1, 'Human Resources'),
(5, 'IT'),
(4, 'Marketing'),
(6, 'Operations'),
(3, 'Sales');

-- Table: employee_readings
DROP TABLE IF EXISTS `employee_readings`;
CREATE TABLE `employee_readings` (
  `id` int NOT NULL AUTO_INCREMENT,
  `employee_id` int NOT NULL,
  `reading_date` date NOT NULL,
  `start_reading` decimal(10,1) NOT NULL,
  `end_reading` decimal(10,1) NOT NULL,
  `distance` decimal(10,1) NOT NULL,
  `entered_by` int NOT NULL,
  `updated_by` int DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `unique_employee_reading` (`employee_id`,`reading_date`),
  KEY `fk_employee_readings_entered_by` (`entered_by`),
  KEY `fk_employee_readings_updated_by` (`updated_by`),
  CONSTRAINT `fk_employee_readings_employee` FOREIGN KEY (`employee_id`) REFERENCES `employees` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_employee_readings_entered_by` FOREIGN KEY (`entered_by`) REFERENCES `users` (`id`),
  CONSTRAINT `fk_employee_readings_updated_by` FOREIGN KEY (`updated_by`) REFERENCES `users` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Table: employees
DROP TABLE IF EXISTS `employees`;
CREATE TABLE `employees` (
  `id` int NOT NULL AUTO_INCREMENT,
  `user_id` int NOT NULL,
  `registration_number` varchar(50) NOT NULL,
  `date_of_birth` date DEFAULT NULL,
  `department_id` int DEFAULT NULL,
  `designation` varchar(100) DEFAULT NULL,
  `joining_date` date DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `registration_number` (`registration_number`),
  KEY `fk_employee_user` (`user_id`),
  KEY `fk_employee_department` (`department_id`),
  CONSTRAINT `fk_employee_department` FOREIGN KEY (`department_id`) REFERENCES `departments` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_employee_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=12 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT INTO `employees` (`id`, `user_id`, `registration_number`, `date_of_birth`, `department_id`, `designation`, `joining_date`, `created_at`) VALUES
(8, 9, 'EMP-2026-0009', '2003-02-17 00:00:00', 2, 'Accountant', '2026-10-28 00:00:00', '2026-11-17 12:08:30'),
(9, 10, 'EMP-2026-0010', '1986-02-04 00:00:00', 6, 'operation manager', '2023-01-17 00:00:00', '2026-11-17 12:13:59'),
(10, 11, 'EMP-2026-0011', '2002-01-16 00:00:00', 6, 'Service Manager', '2026-11-03 00:00:00', '2026-11-17 12:17:46'),
(11, 14, 'EMP-2026-0014', '1999-02-10 00:00:00', 3, 'Sales Manager', '2026-09-22 00:00:00', '2026-11-23 10:30:11');

-- Table: lead_activities
DROP TABLE IF EXISTS `lead_activities`;
CREATE TABLE `lead_activities` (
  `id` int NOT NULL AUTO_INCREMENT,
  `lead_id` int NOT NULL,
  `actor_user_id` int NOT NULL,
  `event_type` varchar(40) NOT NULL,
  `message` varchar(1000) NOT NULL,
  `metadata` json DEFAULT NULL,
  `request_key` varchar(64) NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_lead_activities_request` (`request_key`),
  KEY `idx_lead_activities_timeline` (`lead_id`,`created_at`,`id`),
  KEY `fk_lead_activities_actor` (`actor_user_id`),
  CONSTRAINT `fk_lead_activities_actor` FOREIGN KEY (`actor_user_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_lead_activities_lead` FOREIGN KEY (`lead_id`) REFERENCES `leads` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB AUTO_INCREMENT=968 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT INTO `lead_activities` (`id`, `lead_id`, `actor_user_id`, `event_type`, `message`, `metadata`, `request_key`, `created_at`) VALUES
(811, 116, 1, 'created', 'Lead created in Sales.', '{"status": "Pending", "suryamitra": null, "initialRemark": "lead 1 start workig on this", "channelPartner": null}', '14798769-4f9c-47ec-8515-a8d2b441db7c', '2026-11-29 12:05:44'),
(812, 116, 1, 'business_details_updated', 'Channel Partner or Suryamitra details updated.', '{"channelPartner": {"newValue": "xys", "oldValue": null}}', '1776e84b-59bc-491c-8895-f99a632d2f18', '2026-11-29 12:25:00'),
(813, 116, 1, 'business_details_updated', 'Channel Partner or Suryamitra details updated.', '{"suryamitra": {"newValue": "yt", "oldValue": null}}', 'fe467c6d-78d4-466a-8e3c-674da8220da3', '2026-11-29 12:25:12'),
(814, 116, 1, 'sales_assigned', 'Sales follow-up assigned to Sunny. go on this date', '{"userId": 14, "instruction": "go on this date", "assigneeName": "Sunny", "departmentId": 3}', '88399de5-1925-48f9-b58a-56d2796d7f7f', '2026-11-29 12:27:42'),
(815, 116, 14, 'employee_update_submitted', '11ST REVIEW', '{"assignmentId": 235}', '3632cfb7-a35e-4074-8b85-be0affa871d3', '2026-11-29 13:51:49'),
(816, 116, 1, 'manager_update_acknowledged', 'Employee update reviewed by manager.', '{"decision": "acknowledge", "assignmentId": 235, "updateActivityId": 815}', '5d6d621b-7936-4aa4-834e-bece2c8a7f18', '2026-11-29 13:53:51'),
(817, 116, 1, 'manager_finalized', 'FINAL', '{"to": "Final", "from": "Follow-up", "heldFromStatus": null, "endedAssignmentIds": [235]}', 'dc0207d7-dd54-4e45-9aa0-0451aadbe048', '2026-11-29 13:54:35'),
(818, 116, 1, 'execution_started', 'Execution started with 1 employee assignment.', '{"assignees": [{"userId": 10, "fullName": "Manisha Singh"}], "assignmentCount": 1}', 'd21f3d2c-1dde-4316-8804-5ff20dc1d6fd', '2026-11-29 13:58:22'),
(819, 116, 10, 'execution_submitted', 'Execution work submitted for manager review.', '{"assignmentId": 236}', '528fcee7-63a4-4ac4-a204-016cf2cc312c', '2026-11-29 14:00:25'),
(820, 116, 1, 'execution_assignment_approved', 'Execution work approved by manager.', '{"assignmentId": 236}', '6f0378a0-3779-4e11-b708-abd09a800898', '2026-11-29 14:02:05'),
(821, 116, 1, 'execution_assignment_ended', 'OKAY DONE', '{"assignmentId": 236}', '14c5b1d9-ebd7-4624-bc37-5aac35c00e62', '2026-11-29 14:03:10'),
(822, 116, 1, 'completed', 'COMPLETE', '{"completedBy": 1}', '564a90f1-9250-4d3f-a2b6-74cb2da5ae18', '2026-11-29 14:04:21'),
(925, 116, 1, 'manager_remark', 'DOB', '{"nextFollowUp": null}', 'a55c7a5e-f0f3-45f5-a7f4-67400f5f4434', '2026-11-29 14:52:58'),
(926, 132, 13, 'created', 'Lead created in Sales.', '{"status": "Follow-up", "suryamitra": null, "initialRemark": "customer want sales person visit", "channelPartner": null}', '6a2c826b-ee73-48ab-9bf4-b07081f44261', '2026-11-29 10:42:02'),
(927, 132, 14, 'employee_update_submitted', 'call scheduled', '{"assignmentId": 270}', 'c23477ff-1430-4c6c-ae49-0d7ec845138b', '2026-11-29 10:44:42'),
(928, 132, 13, 'manager_update_acknowledged', 'Employee update reviewed by manager.', '{"decision": "acknowledge", "assignmentId": 270, "updateActivityId": 927}', 'e00a6c0a-a39b-4130-99f8-d2c485c89b73', '2026-11-29 10:48:18'),
(929, 132, 1, 'manager_finalized', 'completed', '{"to": "Final", "from": "Follow-up", "heldFromStatus": null, "endedAssignmentIds": [270]}', '1da094c9-ab62-41cf-adc7-7d91c08a90dc', '2026-11-29 11:01:39'),
(930, 132, 1, 'execution_started', 'Execution started with 1 employee assignment.', '{"assignees": [{"userId": 10, "fullName": "Manisha Singh"}], "assignmentCount": 1}', '984e40d6-8ecf-40c1-844c-5d0e15410701', '2026-11-29 11:03:14'),
(931, 132, 10, 'execution_submitted', 'Execution work submitted for manager review.', '{"assignmentId": 271}', 'c009f6cd-e84c-4ba2-8e8e-46bc78ce40bd', '2026-11-29 11:03:38'),
(932, 132, 1, 'execution_assignment_approved', 'Execution work approved by manager.', '{"assignmentId": 271}', '40d9ff6a-367b-4c0b-b8c6-cbdbacfc82b2', '2026-11-29 11:04:15'),
(933, 132, 1, 'completed', 'completed', '{"completedBy": 1}', '85254e3e-ed5d-40a4-9a1b-6b7a2ee95d4e', '2026-11-29 11:04:25'),
(934, 133, 1, 'created', 'Lead created in Sales.', '{"status": "Pending", "suryamitra": null, "initialRemark": "LEAD CREATED", "channelPartner": "Suresh"}', 'abb1522a-fa1b-4e4d-9307-5ef4190e3993', '2026-11-29 11:27:00'),
(935, 134, 1, 'created', 'Lead created in Sales.', '{"status": "Pending", "suryamitra": "VIVEK", "initialRemark": "SECOND LEAD", "channelPartner": null}', '728b54df-245a-4643-94c2-91f315611687', '2026-11-29 11:28:44'),
(936, 135, 1, 'created', 'Lead created in Sales.', '{"status": "Pending", "suryamitra": "Om", "initialRemark": "third lead", "channelPartner": "Ajay"}', '55449917-0939-452c-9c40-89d3df0b1b7f', '2026-11-29 11:30:43'),
(937, 136, 1, 'created', 'Lead created in Sales.', '{"status": "Pending", "suryamitra": "manoj", "initialRemark": "fourth lead", "channelPartner": null}', '88bb389d-ec79-4d60-81bc-2d5959524736', '2026-11-29 11:32:24'),
(938, 137, 1, 'created', 'Lead created in Sales.', '{"status": "Pending", "suryamitra": null, "initialRemark": "fourth lead", "channelPartner": null}', 'cfb1bc8c-6aea-4eb5-b124-0e22ceb7d50c', '2026-11-29 11:33:20'),
(939, 138, 1, 'created', 'Lead created in Sales.', '{"status": "Pending", "suryamitra": null, "initialRemark": "fifth lead", "channelPartner": null}', '3fda2d3b-3b5d-4be4-a188-fd6a66f47245', '2026-11-29 11:34:06'),
(940, 139, 1, 'created', 'Lead created in Sales.', '{"status": "Pending", "suryamitra": null, "initialRemark": "sixth lead", "channelPartner": null}', 'a5dd6b47-e547-4905-bbd0-caa7e822c34d', '2026-11-29 11:35:02'),
(941, 140, 1, 'created', 'Lead created in Sales.', '{"status": "Pending", "suryamitra": null, "initialRemark": "seventh lead", "channelPartner": null}', '9c19c9ed-c291-4a2c-be83-fd7909248f23', '2026-11-29 11:36:03'),
(942, 141, 1, 'created', 'Lead created in Sales.', '{"status": "Follow-up", "suryamitra": null, "initialRemark": "talk to them", "channelPartner": null}', '06ee063b-ada5-45ce-9797-c7ef21273aa8', '2026-11-29 11:41:06'),
(943, 141, 14, 'employee_update_submitted', 'baat hui 10 ko bulaya hai', '{"assignmentId": 272}', 'f5da0036-ca18-4b1a-99af-da8ba46e3da2', '2026-11-29 11:47:28'),
(944, 141, 1, 'manager_update_acknowledged', 'Employee update reviewed by manager.', '{"decision": "acknowledge", "assignmentId": 272, "updateActivityId": 943}', 'ea620b8a-8453-45dd-9d5b-ff2e6c669e18', '2026-11-29 12:39:53'),
(945, 141, 14, 'employee_update_submitted', 'kariye', '{"assignmentId": 272}', 'e5c39721-08db-4731-81d6-24533396fbda', '2026-11-29 12:40:46'),
(946, 141, 1, 'manager_update_acknowledged', 'Employee update reviewed by manager.', '{"decision": "acknowledge", "assignmentId": 272, "updateActivityId": 945}', '347ad7f7-f82e-48cf-89dd-adc53e54a763', '2026-11-29 12:42:59'),
(947, 141, 1, 'manager_finalized', 'final lead', '{"to": "Final", "from": "Follow-up", "heldFromStatus": null, "endedAssignmentIds": [272]}', '63f2a0f6-d2a9-4c1d-a596-a6579cfa35fc', '2026-11-29 12:45:12'),
(948, 136, 1, 'sales_assigned', 'Sales follow-up assigned to Sunny. sas', '{"userId": 14, "instruction": "sas", "assigneeName": "Sunny", "departmentId": 3}', 'a46d9eea-71cf-4646-9e27-5b0fe597d286', '2026-11-29 12:47:05'),
(949, 138, 1, 'sales_assigned', 'Sales follow-up assigned to Sunny. hii', '{"userId": 14, "instruction": "hii", "assigneeName": "Sunny", "departmentId": 3}', '54ae7c37-c541-4f74-b8fb-d0c5f2fb52e0', '2026-11-29 12:49:32'),
(950, 140, 1, 'sales_assigned', 'Sales follow-up assigned to Sunny. contact this cutomer', '{"userId": 14, "instruction": "contact this cutomer", "assigneeName": "Sunny", "departmentId": 3}', '7c712d45-5260-470e-ae1d-22cddff0f3e2', '2026-11-29 12:51:15'),
(951, 138, 14, 'employee_update_submitted', 'final hai', '{"assignmentId": 274}', '97d909f5-03ca-4605-9413-15034292dc09', '2026-11-29 13:04:39'),
(952, 138, 1, 'manager_update_acknowledged', 'Employee update reviewed by manager.', '{"decision": "acknowledge", "assignmentId": 274, "updateActivityId": 951}', '7b9aa14e-cf90-4e2b-a0d7-ba0188786e58', '2026-11-29 13:08:20'),
(953, 138, 1, 'manager_finalized', 'final', '{"to": "Final", "from": "Follow-up", "heldFromStatus": null, "endedAssignmentIds": [274]}', 'e7c7494c-f48f-494c-81ee-a86312aad254', '2026-11-29 13:09:38'),
(954, 138, 1, 'execution_started', 'Execution started with 2 employee assignments.', '{"assignees": [{"userId": 10, "fullName": "Manisha Singh"}, {"userId": 11, "fullName": "Ashna"}], "assignmentCount": 2}', 'b6e603c1-7ebf-4cfa-9102-16a726c19313', '2026-11-29 13:23:44'),
(955, 138, 11, 'execution_submitted', 'Execution work submitted for manager review.', '{"assignmentId": 277}', '4d07cb7c-45f6-4070-bb4a-5d242520d095', '2026-11-29 13:33:43'),
(956, 138, 1, 'execution_assignment_approved', 'Execution work approved by manager.', '{"assignmentId": 277}', 'eab8f159-5b4d-4624-bf8c-f529929161db', '2026-11-29 13:37:46'),
(957, 138, 1, 'manager_status_changed', 'on hold', '{"to": "On Hold", "from": "Working", "heldFromStatus": "Working", "endedAssignmentIds": [276, 277]}', '353ad567-abb3-41aa-9d81-3907ede121ee', '2026-11-29 13:38:16'),
(958, 138, 1, 'execution_started', 'Execution started with 1 employee assignment.', '{"assignees": [{"userId": 10, "fullName": "Manisha Singh"}], "assignmentCount": 1}', '9b1f6f96-5d19-4e59-9589-2c0baf3de675', '2026-11-29 13:42:04'),
(959, 138, 10, 'execution_submitted', 'Execution work submitted for manager review.', '{"assignmentId": 278}', '5fbf37ca-5c98-4f1b-8d79-a101592fc005', '2026-11-29 13:43:47'),
(960, 138, 1, 'execution_assignment_approved', 'Execution work approved by manager.', '{"assignmentId": 278}', '33d92923-bdf2-46a1-a286-b657ea76e5da', '2026-11-29 13:44:30'),
(961, 138, 1, 'execution_assignment_ended', 'ended', '{"assignmentId": 278}', 'a0af30f2-5b4d-4f31-99dc-6f535a4e6249', '2026-11-29 13:45:06'),
(962, 141, 1, 'execution_started', 'Execution started with 1 employee assignment.', '{"assignees": [{"userId": 10, "fullName": "Manisha Singh"}], "assignmentCount": 1}', 'fd09fbb4-9502-4cbc-90ba-fe73bb965aee', '2026-11-29 13:46:46'),
(963, 141, 10, 'execution_submitted', 'Execution work submitted for manager review.', '{"assignmentId": 279}', '6b7ef465-63fe-43c2-94e4-9b5c22d8ebe1', '2026-11-29 13:47:16'),
(964, 141, 1, 'execution_assignment_rework_requested', 'do this agian', '{"assignmentId": 279}', 'e7a2fed2-7401-4e14-8562-83888520d73f', '2026-11-29 13:48:08'),
(965, 141, 10, 'execution_submitted', 'Execution work submitted for manager review.', '{"assignmentId": 279}', '1694f6b7-4b77-44e4-8e74-a5f4f2acee6f', '2026-11-29 13:49:39'),
(966, 141, 1, 'execution_assignment_approved', 'Execution work approved by manager.', '{"assignmentId": 279}', '2991635d-8505-42e5-a087-5cbf2df60b52', '2026-11-29 13:50:27'),
(967, 141, 1, 'completed', 'completed', '{"completedBy": 1}', 'f35f05be-6e38-47c6-bfa1-8c2422625dd1', '2026-11-29 13:53:39');

-- Table: lead_assignment_events
DROP TABLE IF EXISTS `lead_assignment_events`;
CREATE TABLE `lead_assignment_events` (
  `id` int NOT NULL AUTO_INCREMENT,
  `assignment_id` int NOT NULL,
  `lead_id` int NOT NULL,
  `actor_user_id` int NOT NULL,
  `event_type` varchar(32) NOT NULL,
  `message` varchar(1000) NOT NULL,
  `metadata` json DEFAULT NULL,
  `request_key` varchar(64) NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_lead_assignment_event_request` (`assignment_id`,`request_key`),
  KEY `idx_lead_assignment_events_timeline` (`assignment_id`,`created_at`,`id`),
  KEY `fk_lead_assignment_events_lead` (`lead_id`),
  KEY `fk_lead_assignment_events_actor` (`actor_user_id`),
  CONSTRAINT `fk_lead_assignment_events_actor` FOREIGN KEY (`actor_user_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_lead_assignment_events_assignment` FOREIGN KEY (`assignment_id`) REFERENCES `lead_assignments` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_lead_assignment_events_lead` FOREIGN KEY (`lead_id`) REFERENCES `leads` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB AUTO_INCREMENT=462 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT INTO `lead_assignment_events` (`id`, `assignment_id`, `lead_id`, `actor_user_id`, `event_type`, `message`, `metadata`, `request_key`, `created_at`) VALUES
(362, 235, 116, 14, 'submitted', '11ST REVIEW', NULL, '3632cfb7-a35e-4074-8b85-be0affa871d3', '2026-11-29 13:51:49'),
(363, 235, 116, 1, 'approved', 'Employee update reviewed by manager.', NULL, '5d6d621b-7936-4aa4-834e-bece2c8a7f18', '2026-11-29 13:53:51'),
(364, 236, 116, 1, 'assigned', 'START TAKING LOAN', '{"employeeName": "Manisha Singh"}', 'd21f3d2c-1dde-4316-8804-5ff20dc1d6fd', '2026-11-29 13:58:22'),
(365, 236, 116, 10, 'submitted', 'DONE', NULL, '528fcee7-63a4-4ac4-a204-016cf2cc312c', '2026-11-29 14:00:25'),
(366, 236, 116, 1, 'approved', 'Execution work approved by manager.', NULL, '6f0378a0-3779-4e11-b708-abd09a800898', '2026-11-29 14:02:05'),
(367, 236, 116, 1, 'ended', 'OKAY DONE', NULL, '14c5b1d9-ebd7-4624-bc37-5aac35c00e62', '2026-11-29 14:03:10'),
(434, 270, 132, 14, 'submitted', 'call scheduled', NULL, 'c23477ff-1430-4c6c-ae49-0d7ec845138b', '2026-11-29 10:44:42'),
(435, 270, 132, 13, 'approved', 'Employee update reviewed by manager.', NULL, 'e00a6c0a-a39b-4130-99f8-d2c485c89b73', '2026-11-29 10:48:18'),
(436, 271, 132, 1, 'assigned', 'do this', '{"employeeName": "Manisha Singh"}', '984e40d6-8ecf-40c1-844c-5d0e15410701', '2026-11-29 11:03:14'),
(437, 271, 132, 10, 'submitted', 'done', NULL, 'c009f6cd-e84c-4ba2-8e8e-46bc78ce40bd', '2026-11-29 11:03:38'),
(438, 271, 132, 1, 'approved', 'Execution work approved by manager.', NULL, '40d9ff6a-367b-4c0b-b8c6-cbdbacfc82b2', '2026-11-29 11:04:15'),
(439, 271, 132, 1, 'lead_completed', 'Lead completed.', NULL, '85254e3e-ed5d-40a4-9a1b-6b7a2ee95d4e', '2026-11-29 11:04:25'),
(440, 272, 141, 14, 'submitted', 'baat hui 10 ko bulaya hai', NULL, 'f5da0036-ca18-4b1a-99af-da8ba46e3da2', '2026-11-29 11:47:28'),
(441, 272, 141, 1, 'approved', 'Employee update reviewed by manager.', NULL, 'ea620b8a-8453-45dd-9d5b-ff2e6c669e18', '2026-11-29 12:39:53'),
(442, 272, 141, 14, 'submitted', 'kariye', NULL, 'e5c39721-08db-4731-81d6-24533396fbda', '2026-11-29 12:40:46'),
(443, 272, 141, 1, 'approved', 'Employee update reviewed by manager.', NULL, '347ad7f7-f82e-48cf-89dd-adc53e54a763', '2026-11-29 12:42:59'),
(444, 274, 138, 14, 'submitted', 'final hai', NULL, '97d909f5-03ca-4605-9413-15034292dc09', '2026-11-29 13:04:39'),
(445, 274, 138, 1, 'approved', 'Employee update reviewed by manager.', NULL, '7b9aa14e-cf90-4e2b-a0d7-ba0188786e58', '2026-11-29 13:08:20'),
(446, 276, 138, 1, 'assigned', 'hey start working', '{"employeeName": "Manisha Singh"}', 'b6e603c1-7ebf-4cfa-9102-16a726c19313', '2026-11-29 13:23:44'),
(447, 277, 138, 1, 'assigned', 'start working', '{"employeeName": "Ashna"}', 'b6e603c1-7ebf-4cfa-9102-16a726c19313', '2026-11-29 13:23:44'),
(448, 277, 138, 11, 'submitted', 'dgd', NULL, '4d07cb7c-45f6-4070-bb4a-5d242520d095', '2026-11-29 13:33:43'),
(449, 277, 138, 1, 'approved', 'Execution work approved by manager.', NULL, 'eab8f159-5b4d-4624-bf8c-f529929161db', '2026-11-29 13:37:46'),
(450, 276, 138, 1, 'ended', 'on hold', '{"status": "On Hold"}', '353ad567-abb3-41aa-9d81-3907ede121ee', '2026-11-29 13:38:16'),
(451, 277, 138, 1, 'ended', 'on hold', '{"status": "On Hold"}', '353ad567-abb3-41aa-9d81-3907ede121ee', '2026-11-29 13:38:16'),
(452, 278, 138, 1, 'assigned', 'done', '{"employeeName": "Manisha Singh"}', '9b1f6f96-5d19-4e59-9589-2c0baf3de675', '2026-11-29 13:42:04'),
(453, 278, 138, 10, 'submitted', 'DSDGHFT', NULL, '5fbf37ca-5c98-4f1b-8d79-a101592fc005', '2026-11-29 13:43:47'),
(454, 278, 138, 1, 'approved', 'Execution work approved by manager.', NULL, '33d92923-bdf2-46a1-a286-b657ea76e5da', '2026-11-29 13:44:30'),
(455, 278, 138, 1, 'ended', 'ended', NULL, 'a0af30f2-5b4d-4f31-99dc-6f535a4e6249', '2026-11-29 13:45:06'),
(456, 279, 141, 1, 'assigned', 'done', '{"employeeName": "Manisha Singh"}', 'fd09fbb4-9502-4cbc-90ba-fe73bb965aee', '2026-11-29 13:46:46'),
(457, 279, 141, 10, 'submitted', 'FSGBF', NULL, '6b7ef465-63fe-43c2-94e4-9b5c22d8ebe1', '2026-11-29 13:47:16'),
(458, 279, 141, 1, 'rework_requested', 'do this agian', NULL, 'e7a2fed2-7401-4e14-8562-83888520d73f', '2026-11-29 13:48:08'),
(459, 279, 141, 10, 'submitted', 'JDGHZD', NULL, '1694f6b7-4b77-44e4-8e74-a5f4f2acee6f', '2026-11-29 13:49:39'),
(460, 279, 141, 1, 'approved', 'Execution work approved by manager.', NULL, '2991635d-8505-42e5-a087-5cbf2df60b52', '2026-11-29 13:50:27'),
(461, 279, 141, 1, 'lead_completed', 'Lead completed.', NULL, 'f35f05be-6e38-47c6-bfa1-8c2422625dd1', '2026-11-29 13:53:39');

-- Table: lead_assignments
DROP TABLE IF EXISTS `lead_assignments`;
CREATE TABLE `lead_assignments` (
  `id` int NOT NULL AUTO_INCREMENT,
  `lead_id` int NOT NULL,
  `user_id` int NOT NULL,
  `department_id` int NOT NULL,
  `assignment_type` varchar(16) NOT NULL,
  `assigned_by_user_id` int NOT NULL,
  `instruction` varchar(1000) DEFAULT NULL,
  `started_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `ended_at` datetime DEFAULT NULL,
  `ended_reason` varchar(1000) DEFAULT NULL,
  `work_status` varchar(24) NOT NULL DEFAULT 'assigned',
  `latest_update` varchar(1000) DEFAULT NULL,
  `submitted_at` datetime DEFAULT NULL,
  `reviewed_at` datetime DEFAULT NULL,
  `reviewed_by_user_id` int DEFAULT NULL,
  `review_instruction` varchar(1000) DEFAULT NULL,
  `active_execution_user_id` int GENERATED ALWAYS AS ((case when ((`assignment_type` = _utf8mb4'execution') and (`ended_at` is null)) then `user_id` else NULL end)) STORED,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_lead_active_execution_employee` (`lead_id`,`active_execution_user_id`),
  KEY `idx_lead_assignments_current` (`lead_id`,`ended_at`,`id`),
  KEY `idx_lead_assignments_user` (`user_id`,`ended_at`),
  KEY `fk_lead_assignments_department` (`department_id`),
  KEY `fk_lead_assignments_actor` (`assigned_by_user_id`),
  KEY `idx_lead_assignments_active_status` (`lead_id`,`assignment_type`,`ended_at`,`work_status`),
  KEY `fk_lead_assignment_reviewer` (`reviewed_by_user_id`),
  CONSTRAINT `fk_lead_assignment_reviewer` FOREIGN KEY (`reviewed_by_user_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_lead_assignments_actor` FOREIGN KEY (`assigned_by_user_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_lead_assignments_department` FOREIGN KEY (`department_id`) REFERENCES `departments` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_lead_assignments_lead` FOREIGN KEY (`lead_id`) REFERENCES `leads` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_lead_assignments_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB AUTO_INCREMENT=280 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT INTO `lead_assignments` (`id`, `lead_id`, `user_id`, `department_id`, `assignment_type`, `assigned_by_user_id`, `instruction`, `started_at`, `ended_at`, `ended_reason`, `work_status`, `latest_update`, `submitted_at`, `reviewed_at`, `reviewed_by_user_id`, `review_instruction`, `active_execution_user_id`) VALUES
(235, 116, 14, 3, 'sales', 1, 'go on this date', '2026-11-29 12:27:42', '2026-11-29 13:54:35', 'FINAL', 'assigned', '11ST REVIEW', '2026-11-29 13:51:49', '2026-11-29 13:53:51', 1, NULL, NULL),
(236, 116, 10, 6, 'execution', 1, 'START TAKING LOAN', '2026-11-29 13:58:22', '2026-11-29 14:03:10', 'OKAY DONE', 'ended', 'DONE', '2026-11-29 14:00:25', '2026-11-29 14:02:05', 1, NULL, NULL),
(270, 132, 14, 3, 'sales', 13, 'New Sales follow-up.', '2026-11-29 10:42:02', '2026-11-29 11:01:39', 'completed', 'assigned', 'call scheduled', '2026-11-29 10:44:42', '2026-11-29 10:48:18', 13, NULL, NULL),
(271, 132, 10, 6, 'execution', 1, 'do this', '2026-11-29 11:03:14', '2026-11-29 11:04:25', 'Lead completed.', 'approved', 'done', '2026-11-29 11:03:38', '2026-11-29 11:04:15', 1, NULL, NULL),
(272, 141, 14, 3, 'sales', 1, 'New Sales follow-up.', '2026-11-29 11:41:06', '2026-11-29 12:45:12', 'final lead', 'assigned', 'kariye', '2026-11-29 12:40:46', '2026-11-29 12:42:59', 1, NULL, NULL),
(273, 136, 14, 3, 'sales', 1, 'sas', '2026-11-29 12:47:05', NULL, NULL, 'assigned', NULL, NULL, NULL, NULL, NULL, NULL),
(274, 138, 14, 3, 'sales', 1, 'hii', '2026-11-29 12:49:32', '2026-11-29 13:09:38', 'final', 'assigned', 'final hai', '2026-11-29 13:04:39', '2026-11-29 13:08:20', 1, NULL, NULL),
(275, 140, 14, 3, 'sales', 1, 'contact this cutomer', '2026-11-29 12:51:15', NULL, NULL, 'assigned', NULL, NULL, NULL, NULL, NULL, NULL),
(276, 138, 10, 6, 'execution', 1, 'hey start working', '2026-11-29 13:23:44', '2026-11-29 13:38:16', 'on hold', 'ended', NULL, NULL, NULL, NULL, NULL, NULL),
(277, 138, 11, 6, 'execution', 1, 'start working', '2026-11-29 13:23:44', '2026-11-29 13:38:16', 'on hold', 'ended', 'dgd', '2026-11-29 13:33:43', '2026-11-29 13:37:46', 1, NULL, NULL),
(278, 138, 10, 6, 'execution', 1, 'done', '2026-11-29 13:42:04', '2026-11-29 13:45:06', 'ended', 'ended', 'DSDGHFT', '2026-11-29 13:43:47', '2026-11-29 13:44:30', 1, NULL, NULL),
(279, 141, 10, 6, 'execution', 1, 'done', '2026-11-29 13:46:46', '2026-11-29 13:53:39', 'Lead completed.', 'approved', 'JDGHZD', '2026-11-29 13:49:39', '2026-11-29 13:50:27', 1, NULL, NULL);

-- Table: lead_sales_followup_events
DROP TABLE IF EXISTS `lead_sales_followup_events`;
CREATE TABLE `lead_sales_followup_events` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `schedule_id` bigint unsigned NOT NULL,
  `lead_id` int NOT NULL,
  `assignment_id` int DEFAULT NULL,
  `actor_user_id` int NOT NULL,
  `event_type` varchar(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `previous_date` date DEFAULT NULL,
  `previous_time` time DEFAULT NULL,
  `new_date` date DEFAULT NULL,
  `new_time` time DEFAULT NULL,
  `action` varchar(16) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `note` varchar(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `reason` varchar(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `outcome` varchar(1000) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `manager_acknowledged_by_user_id` int DEFAULT NULL,
  `manager_acknowledged_at` datetime DEFAULT NULL,
  `review_closed_at` datetime DEFAULT NULL,
  `review_close_reason` varchar(40) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `request_key` varchar(80) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_sales_followup_event_request` (`request_key`),
  KEY `idx_sales_followup_event_review` (`lead_id`,`manager_acknowledged_at`,`id`),
  KEY `idx_sales_followup_event_schedule` (`schedule_id`,`id`),
  KEY `fk_sales_followup_event_assignment` (`assignment_id`),
  KEY `fk_sales_followup_event_actor` (`actor_user_id`),
  KEY `fk_sales_followup_event_acknowledger` (`manager_acknowledged_by_user_id`),
  CONSTRAINT `fk_sales_followup_event_acknowledger` FOREIGN KEY (`manager_acknowledged_by_user_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_sales_followup_event_actor` FOREIGN KEY (`actor_user_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_sales_followup_event_assignment` FOREIGN KEY (`assignment_id`) REFERENCES `lead_assignments` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_sales_followup_event_lead` FOREIGN KEY (`lead_id`) REFERENCES `leads` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_sales_followup_event_schedule` FOREIGN KEY (`schedule_id`) REFERENCES `lead_sales_followups` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_sales_followup_event_type` CHECK ((`event_type` in (_utf8mb4'created',_utf8mb4'changed',_utf8mb4'outcome',_utf8mb4'cancelled')))
) ENGINE=InnoDB AUTO_INCREMENT=44 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO `lead_sales_followup_events` (`id`, `schedule_id`, `lead_id`, `assignment_id`, `actor_user_id`, `event_type`, `previous_date`, `previous_time`, `new_date`, `new_time`, `action`, `note`, `reason`, `outcome`, `manager_acknowledged_by_user_id`, `manager_acknowledged_at`, `review_closed_at`, `review_close_reason`, `request_key`, `created_at`) VALUES
(24, 13, 116, NULL, 1, 'created', NULL, NULL, '2026-11-30 00:00:00', NULL, 'visit', NULL, NULL, NULL, 1, '2026-11-29 12:25:48', NULL, NULL, 'c2fb0743-13ba-4ac6-ac54-3b374a24650a', '2026-11-29 12:25:47'),
(25, 13, 116, NULL, 1, 'changed', '2026-11-30 00:00:00', NULL, '2026-11-30 00:00:00', NULL, 'visit', NULL, 'Transferred to the newly assigned Sales employee.', NULL, 1, '2026-11-29 12:27:42', NULL, NULL, '88399de5-1925-48f9-b58a-56d2796d7f7f_schedule_transfer_13', '2026-11-29 12:27:42'),
(26, 13, 116, 235, 14, 'outcome', '2026-11-30 00:00:00', NULL, '2026-11-30 00:00:00', NULL, 'visit', NULL, NULL, 'done', NULL, NULL, '2026-11-29 14:04:21', 'lead_completed', '4e1d3e4a-152e-427c-82a7-d7202b63ab66', '2026-11-29 13:09:51'),
(27, 14, 116, 235, 1, 'created', NULL, NULL, '2026-11-30 00:00:00', NULL, 'call', NULL, NULL, NULL, 1, '2026-11-29 13:15:03', NULL, NULL, 'f3c9a2c0-ff44-4fc0-bab9-afa8e7713250', '2026-11-29 13:15:03'),
(28, 14, 116, 235, 14, 'outcome', '2026-11-30 00:00:00', NULL, '2026-11-30 00:00:00', NULL, 'call', NULL, NULL, 'DONE 2', NULL, NULL, '2026-11-29 14:04:21', 'lead_completed', 'b81d4e3f-46fa-45f8-a0b3-bb0ab9ba0e3d', '2026-11-29 13:50:29'),
(42, 22, 132, 270, 14, 'created', NULL, NULL, '2026-11-30 00:00:00', NULL, 'call', NULL, NULL, NULL, NULL, NULL, '2026-11-29 11:04:25', 'lead_completed', '2a1fc070-7513-4a11-9f57-9332bd0f97a7', '2026-11-29 10:44:26'),
(43, 22, 132, 270, 1, 'cancelled', '2026-11-30 00:00:00', NULL, '2026-11-30 00:00:00', NULL, 'call', NULL, 'Lead moved to Final: completed', NULL, 1, '2026-11-29 11:01:40', NULL, NULL, '1da094c9-ab62-41cf-adc7-7d91c08a90dc_schedule_22', '2026-11-29 11:01:39');

-- Table: lead_sales_followups
DROP TABLE IF EXISTS `lead_sales_followups`;
CREATE TABLE `lead_sales_followups` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `lead_id` int NOT NULL,
  `assignment_id` int DEFAULT NULL,
  `action` varchar(16) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `scheduled_date` date NOT NULL,
  `scheduled_time` time DEFAULT NULL,
  `note` varchar(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `status` varchar(16) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'pending',
  `version` int NOT NULL DEFAULT '1',
  `created_by_user_id` int NOT NULL,
  `updated_by_user_id` int NOT NULL,
  `completed_at` datetime DEFAULT NULL,
  `cancelled_at` datetime DEFAULT NULL,
  `pending_assignment_id` int GENERATED ALWAYS AS ((case when ((`status` = _utf8mb4'pending') and (`assignment_id` is not null)) then `assignment_id` else NULL end)) STORED,
  `pending_unassigned_lead_id` int GENERATED ALWAYS AS ((case when ((`status` = _utf8mb4'pending') and (`assignment_id` is null)) then `lead_id` else NULL end)) STORED,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_sales_followup_pending_assignment` (`pending_assignment_id`),
  UNIQUE KEY `uq_sales_followup_pending_unassigned_lead` (`pending_unassigned_lead_id`),
  KEY `idx_sales_followup_date_status` (`status`,`scheduled_date`,`scheduled_time`),
  KEY `idx_sales_followup_lead` (`lead_id`,`id`),
  KEY `fk_sales_followup_assignment` (`assignment_id`),
  KEY `fk_sales_followup_creator` (`created_by_user_id`),
  KEY `fk_sales_followup_updater` (`updated_by_user_id`),
  CONSTRAINT `fk_sales_followup_assignment` FOREIGN KEY (`assignment_id`) REFERENCES `lead_assignments` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_sales_followup_creator` FOREIGN KEY (`created_by_user_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_sales_followup_lead` FOREIGN KEY (`lead_id`) REFERENCES `leads` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_sales_followup_updater` FOREIGN KEY (`updated_by_user_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_sales_followup_action` CHECK ((`action` in (_utf8mb4'call',_utf8mb4'visit',_utf8mb4'follow-up'))),
  CONSTRAINT `chk_sales_followup_status` CHECK ((`status` in (_utf8mb4'pending',_utf8mb4'completed',_utf8mb4'cancelled')))
) ENGINE=InnoDB AUTO_INCREMENT=23 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO `lead_sales_followups` (`id`, `lead_id`, `assignment_id`, `action`, `scheduled_date`, `scheduled_time`, `note`, `status`, `version`, `created_by_user_id`, `updated_by_user_id`, `completed_at`, `cancelled_at`, `pending_assignment_id`, `pending_unassigned_lead_id`) VALUES
(13, 116, 235, 'visit', '2026-11-30 00:00:00', NULL, NULL, 'completed', 3, 1, 14, '2026-11-29 13:09:51', NULL, NULL, NULL),
(14, 116, 235, 'call', '2026-11-30 00:00:00', NULL, NULL, 'completed', 2, 1, 14, '2026-11-29 13:50:29', NULL, NULL, NULL),
(22, 132, 270, 'call', '2026-11-30 00:00:00', NULL, NULL, 'cancelled', 2, 14, 1, NULL, '2026-11-29 11:01:39', NULL, NULL);

-- Table: leads
DROP TABLE IF EXISTS `leads`;
CREATE TABLE `leads` (
  `id` int NOT NULL AUTO_INCREMENT,
  `customer_name` varchar(100) NOT NULL,
  `customer_phone` varchar(20) NOT NULL,
  `customer_alternate_phone` varchar(10) DEFAULT NULL,
  `address` varchar(500) NOT NULL,
  `source` varchar(20) DEFAULT NULL,
  `referred_by` varchar(100) DEFAULT NULL,
  `referrer_phone` varchar(20) DEFAULT NULL,
  `channel_partner` varchar(160) DEFAULT NULL,
  `suryamitra` varchar(160) DEFAULT NULL,
  `lead_type` varchar(20) DEFAULT NULL,
  `commission` varchar(160) DEFAULT NULL,
  `department_id` int NOT NULL,
  `current_department_id` int DEFAULT NULL,
  `lead_date` date NOT NULL,
  `initial_remark` varchar(1000) NOT NULL,
  `latest_remark` varchar(1000) NOT NULL,
  `next_follow_up_date` date DEFAULT NULL,
  `status` varchar(24) NOT NULL,
  `held_from_status` varchar(24) DEFAULT NULL,
  `created_by_user_id` int NOT NULL,
  `assigned_to_user_id` int DEFAULT NULL,
  `assigned_department_id` int DEFAULT NULL,
  `needs_creator_review` tinyint(1) NOT NULL DEFAULT '0',
  `review_kind` varchar(32) DEFAULT NULL,
  `finalized_at` datetime DEFAULT NULL,
  `final_confirmed_at` datetime DEFAULT NULL,
  `final_confirmed_by_user_id` int DEFAULT NULL,
  `work_started_at` datetime DEFAULT NULL,
  `work_review_pending` tinyint(1) NOT NULL DEFAULT '0',
  `work_review_submitted_at` datetime DEFAULT NULL,
  `cancelled_at` datetime DEFAULT NULL,
  `completed_at` datetime DEFAULT NULL,
  `completed_by_user_id` int DEFAULT NULL,
  `version` int NOT NULL DEFAULT '1',
  `create_request_key` varchar(64) NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_leads_create_request` (`created_by_user_id`,`create_request_key`),
  KEY `idx_leads_status_followup` (`status`,`next_follow_up_date`),
  KEY `idx_leads_assignee_status` (`assigned_to_user_id`,`status`),
  KEY `idx_leads_creator_review` (`created_by_user_id`,`needs_creator_review`,`status`),
  KEY `idx_leads_created_at` (`created_at`),
  KEY `fk_leads_department` (`department_id`),
  KEY `fk_leads_current_department` (`current_department_id`),
  KEY `fk_leads_assigned_department` (`assigned_department_id`),
  KEY `fk_leads_final_confirmer` (`final_confirmed_by_user_id`),
  KEY `fk_leads_completer` (`completed_by_user_id`),
  CONSTRAINT `fk_leads_assigned_department` FOREIGN KEY (`assigned_department_id`) REFERENCES `departments` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_leads_assignee` FOREIGN KEY (`assigned_to_user_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_leads_completer` FOREIGN KEY (`completed_by_user_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_leads_creator` FOREIGN KEY (`created_by_user_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_leads_current_department` FOREIGN KEY (`current_department_id`) REFERENCES `departments` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_leads_department` FOREIGN KEY (`department_id`) REFERENCES `departments` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_leads_final_confirmer` FOREIGN KEY (`final_confirmed_by_user_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB AUTO_INCREMENT=142 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT INTO `leads` (`id`, `customer_name`, `customer_phone`, `customer_alternate_phone`, `address`, `source`, `referred_by`, `referrer_phone`, `channel_partner`, `suryamitra`, `lead_type`, `commission`, `department_id`, `current_department_id`, `lead_date`, `initial_remark`, `latest_remark`, `next_follow_up_date`, `status`, `held_from_status`, `created_by_user_id`, `assigned_to_user_id`, `assigned_department_id`, `needs_creator_review`, `review_kind`, `finalized_at`, `final_confirmed_at`, `final_confirmed_by_user_id`, `work_started_at`, `work_review_pending`, `work_review_submitted_at`, `cancelled_at`, `completed_at`, `completed_by_user_id`, `version`, `create_request_key`, `created_at`, `updated_at`) VALUES
(116, 'LEAD 1', '6454545454', NULL, 'KATra', 'Referral', NULL, NULL, 'xys', 'yt', 'Residential', NULL, 3, 6, '2026-11-29 00:00:00', 'lead 1 start workig on this', 'DOB', NULL, 'Completed', NULL, 1, NULL, NULL, 0, NULL, '2026-11-29 13:54:35', NULL, NULL, '2026-11-29 13:58:22', 0, NULL, NULL, '2026-11-29 14:04:21', 1, 16, '14798769-4f9c-47ec-8515-a8d2b441db7c', '2026-11-29 12:05:44', '2026-11-29 14:52:58'),
(132, 'Sushil', '9897878787', NULL, 'kamla nagar agra', 'Phone', 'akash', NULL, NULL, NULL, 'Residential', NULL, 3, 6, '2026-11-29 00:00:00', 'customer want sales person visit', 'completed', '2026-11-30 00:00:00', 'Completed', NULL, 13, NULL, NULL, 0, NULL, '2026-11-29 11:01:39', NULL, NULL, '2026-11-29 11:03:14', 0, NULL, NULL, '2026-11-29 11:04:25', 1, 8, '6a2c826b-ee73-48ab-9bf4-b07081f44261', '2026-11-29 10:42:02', '2026-11-29 11:04:25'),
(133, 'Vinod', '6544548787', '6565645987', 'Kamla Nagar', 'Referral', 'xyz', '8998212454', 'Suresh', NULL, 'Residential', NULL, 3, NULL, '2026-11-29 00:00:00', 'LEAD CREATED', 'LEAD CREATED', NULL, 'Pending', NULL, 1, NULL, NULL, 0, NULL, NULL, NULL, NULL, NULL, 0, NULL, NULL, NULL, NULL, 1, 'abb1522a-fa1b-4e4d-9307-5ef4190e3993', '2026-11-29 11:27:00', '2026-11-29 11:27:00'),
(134, 'SUNITA', '9656546545', '6646797987', 'KAMLA NAGAR', 'Website', NULL, NULL, NULL, 'VIVEK', 'Residential', NULL, 3, NULL, '2026-11-29 00:00:00', 'SECOND LEAD', 'SECOND LEAD', NULL, 'Pending', NULL, 1, NULL, NULL, 0, NULL, NULL, NULL, NULL, NULL, 0, NULL, NULL, NULL, NULL, 1, '728b54df-245a-4643-94c2-91f315611687', '2026-11-29 11:28:44', '2026-11-29 11:28:44'),
(135, 'SITA', '9654654316', '8654786455', 'Sita Nagar', 'Walk-in', NULL, NULL, 'Ajay', 'Om', 'Commercial', NULL, 3, NULL, '2026-11-29 00:00:00', 'third lead', 'third lead', NULL, 'Pending', NULL, 1, NULL, NULL, 0, NULL, NULL, NULL, NULL, NULL, 0, NULL, NULL, NULL, NULL, 1, '55449917-0939-452c-9c40-89d3df0b1b7f', '2026-11-29 11:30:43', '2026-11-29 11:30:43'),
(136, 'Pooja', '6965425156', '6563215621', 'Bhagwan talkies', 'Phone', NULL, NULL, NULL, 'manoj', 'Residential', NULL, 3, 3, '2026-11-29 00:00:00', 'fourth lead', 'fourth lead', NULL, 'Follow-up', NULL, 1, 14, 3, 0, NULL, NULL, NULL, NULL, NULL, 0, NULL, NULL, NULL, NULL, 2, '88bb389d-ec79-4d60-81bc-2d5959524736', '2026-11-29 11:32:24', '2026-11-29 12:47:05'),
(137, 'Krishna', '9645654314', '6531254544', 'dayalbagh', 'Website', NULL, NULL, NULL, NULL, 'Residential', NULL, 3, NULL, '2026-11-29 00:00:00', 'fourth lead', 'fourth lead', NULL, 'Pending', NULL, 1, NULL, NULL, 0, NULL, NULL, NULL, NULL, NULL, 0, NULL, NULL, NULL, NULL, 1, 'cfb1bc8c-6aea-4eb5-b124-0e22ceb7d50c', '2026-11-29 11:33:20', '2026-11-29 11:33:20'),
(138, 'honey', '9654521545', '6646797987', 'khandari', NULL, NULL, NULL, NULL, NULL, 'Residential', NULL, 3, 6, '2026-11-29 00:00:00', 'fifth lead', 'on hold', NULL, 'Working', NULL, 1, NULL, NULL, 0, NULL, '2026-11-29 13:09:38', NULL, NULL, '2026-11-29 13:23:44', 0, NULL, NULL, NULL, NULL, 11, '3fda2d3b-3b5d-4be4-a188-fd6a66f47245', '2026-11-29 11:34:06', '2026-11-29 13:45:06'),
(139, 'Sumit', '6845657845', '8645124584', 'khandoli', NULL, NULL, NULL, NULL, NULL, 'Residential', NULL, 3, NULL, '2026-11-29 00:00:00', 'sixth lead', 'sixth lead', NULL, 'Pending', NULL, 1, NULL, NULL, 0, NULL, NULL, NULL, NULL, NULL, 0, NULL, NULL, NULL, NULL, 1, 'a5dd6b47-e547-4905-bbd0-caa7e822c34d', '2026-11-29 11:35:02', '2026-11-29 11:35:02'),
(140, 'Praveen', '6965215685', '8764874867', 'jivni mandi', NULL, NULL, NULL, NULL, NULL, 'Commercial', NULL, 3, 3, '2026-11-29 00:00:00', 'seventh lead', 'seventh lead', NULL, 'Follow-up', NULL, 1, 14, 3, 0, NULL, NULL, NULL, NULL, NULL, 0, NULL, NULL, NULL, NULL, 2, '9c19c9ed-c291-4a2c-be83-fd7909248f23', '2026-11-29 11:36:03', '2026-11-29 12:51:15'),
(141, 'fulmati', '9654546545', '8654646464', 'jicojceoj', 'Referral', NULL, NULL, NULL, NULL, 'Commercial', NULL, 3, 6, '2026-11-29 00:00:00', 'talk to them', 'completed', '2026-12-02 00:00:00', 'Completed', NULL, 1, NULL, NULL, 0, NULL, '2026-11-29 12:45:12', NULL, NULL, '2026-11-29 13:46:46', 0, NULL, NULL, '2026-11-29 13:53:39', 1, 10, '06ee063b-ada5-45ce-9797-c7ef21273aa8', '2026-11-29 11:41:06', '2026-11-29 13:53:39');

-- Table: notifications
DROP TABLE IF EXISTS `notifications`;
CREATE TABLE `notifications` (
  `id` int NOT NULL AUTO_INCREMENT,
  `user_id` int NOT NULL,
  `type` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `title` varchar(150) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `message` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `reference_id` int DEFAULT NULL,
  `link` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `is_read` tinyint(1) NOT NULL DEFAULT '0',
  `read_at` datetime DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_notifications_user_created` (`user_id`,`created_at`),
  KEY `idx_notifications_user_read` (`user_id`,`is_read`),
  CONSTRAINT `fk_notifications_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=889 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO `notifications` (`id`, `user_id`, `type`, `title`, `message`, `reference_id`, `link`, `is_read`, `read_at`, `created_at`) VALUES
(730, 14, 'lead_assigned', 'Lead assigned', 'A Sales lead is ready for follow-up.', 116, '/employee-leads/116?assignmentId=235', 0, NULL, '2026-11-29 06:57:42'),
(731, 14, 'lead_schedule_changed', 'Appointment assigned to you', 'A pending visit for LEAD 1 on 2026-11-30 was transferred to your assignment.', 116, '/employee-leads/116?assignmentId=235&scheduleId=13', 1, '2026-11-29 13:01:28', '2026-11-29 06:57:42'),
(732, 1, 'lead_schedule_review', 'Follow-up outcome needs acknowledgement', 'An employee recorded a follow-up outcome for LEAD 1: done', 116, '/leads/116?reviewScheduleId=13', 1, '2026-11-29 13:14:05', '2026-11-29 07:39:51'),
(733, 14, 'lead_schedule_changed', 'Sales follow-up updated', 'A user scheduled a call for LEAD 1 on 2026-11-30.', 116, '/employee-leads/116?assignmentId=235&scheduleId=14', 1, '2026-11-29 14:04:21', '2026-11-29 07:45:03'),
(734, 1, 'lead_schedule_review', 'Follow-up outcome needs acknowledgement', 'An employee recorded a follow-up outcome for LEAD 1: DONE 2', 116, '/leads/116?reviewScheduleId=14', 1, '2026-11-29 14:04:21', '2026-11-29 08:20:29'),
(735, 1, 'lead_manager_review', 'Lead update needs review', 'An assigned employee submitted a lead update.', 116, '/leads/116?reviewAssignmentId=235', 1, '2026-11-29 13:52:27', '2026-11-29 08:21:49'),
(736, 14, 'lead_update_reviewed', 'Update reviewed', 'Employee update reviewed by manager.', 116, '/employee-leads/116?assignmentId=235', 1, '2026-11-29 13:54:09', '2026-11-29 08:23:51'),
(737, 14, 'lead_assignment_ended', 'Lead assignment ended', 'The manager changed this lead to Final.', 116, '/employee-leads/116/history/235', 0, NULL, '2026-11-29 08:24:35'),
(738, 10, 'lead_execution_assigned', 'Execution work assigned', 'Execution work is assigned to you.', 116, '/employee-leads/116?assignmentId=236', 1, '2026-11-29 13:59:57', '2026-11-29 08:28:22'),
(739, 1, 'lead_manager_review', 'Execution work needs review', 'An assigned employee submitted execution work for review.', 116, '/leads/116?reviewAssignmentId=236', 1, '2026-11-29 14:00:41', '2026-11-29 08:30:25'),
(740, 10, 'lead_work_approved', 'Work approved', 'Execution work approved by manager.', 116, '/employee-leads/116/history/236', 0, NULL, '2026-11-29 08:32:05'),
(741, 10, 'lead_assignment_ended', 'Work assignment ended', 'OKAY DONE', 116, '/employee-leads/116/history/236', 1, '2026-11-29 11:00:04', '2026-11-29 08:33:10'),
(850, 14, 'lead_assigned', 'Lead assigned', 'A Sales lead is ready for follow-up.', 132, '/employee-leads/132?assignmentId=270', 1, '2026-11-29 10:42:45', '2026-11-29 10:42:02'),
(851, 13, 'lead_schedule_review', 'Sales follow-up needs acknowledgement', 'A user scheduled a call for Sushil on 2026-11-30.', 132, '/leads/132?reviewScheduleId=22', 1, '2026-11-29 11:04:25', '2026-11-29 10:44:26'),
(852, 13, 'lead_manager_review', 'Lead update needs review', 'An assigned employee submitted a lead update.', 132, '/leads/132?reviewAssignmentId=270', 0, NULL, '2026-11-29 10:44:42'),
(853, 14, 'lead_update_reviewed', 'Update reviewed', 'Employee update reviewed by manager.', 132, '/employee-leads/132?assignmentId=270', 0, NULL, '2026-11-29 10:48:18'),
(854, 14, 'lead_schedule_cancelled', 'Appointment cancelled', 'The Sales appointment for Sushil was cancelled because the lead left Sales follow-up. Lead moved to Final: completed', 132, '/employee-leads/132?assignmentId=270&scheduleId=22', 1, '2026-11-29 11:04:25', '2026-11-29 11:01:39'),
(855, 14, 'lead_assignment_ended', 'Lead assignment ended', 'The manager changed this lead to Final.', 132, '/employee-leads/132/history/270', 0, NULL, '2026-11-29 11:01:39'),
(856, 13, 'lead_finalized', 'Lead finalized', 'A manager marked this lead Final.', 132, '/leads/132', 0, NULL, '2026-11-29 11:01:39'),
(857, 10, 'lead_execution_assigned', 'Execution work assigned', 'Execution work is assigned to you.', 132, '/employee-leads/132?assignmentId=271', 0, NULL, '2026-11-29 11:03:14'),
(858, 13, 'lead_manager_review', 'Execution work needs review', 'An assigned employee submitted execution work for review.', 132, '/leads/132?reviewAssignmentId=271', 0, NULL, '2026-11-29 11:03:38'),
(859, 10, 'lead_work_approved', 'Work approved', 'Execution work approved by manager.', 132, '/employee-leads/132/history/271', 0, NULL, '2026-11-29 11:04:15'),
(860, 10, 'lead_completed', 'Lead completed', 'The manager completed this lead.', 132, '/employee-leads/132/history/271', 0, NULL, '2026-11-29 11:04:25'),
(861, 14, 'lead_assigned', 'Lead assigned', 'A Sales lead is ready for follow-up.', 141, '/employee-leads/141?assignmentId=272', 1, '2026-11-29 11:42:58', '2026-11-29 11:41:06'),
(862, 1, 'lead_manager_review', 'Lead update needs review', 'An assigned employee submitted a lead update.', 141, '/leads/141?reviewAssignmentId=272', 0, NULL, '2026-11-29 11:47:28'),
(863, 14, 'lead_update_reviewed', 'Update reviewed', 'Employee update reviewed by manager.', 141, '/employee-leads/141?assignmentId=272', 0, NULL, '2026-11-29 12:39:53'),
(864, 1, 'lead_manager_review', 'Lead update needs review', 'An assigned employee submitted a lead update.', 141, '/leads/141?reviewAssignmentId=272', 1, '2026-11-29 12:40:58', '2026-11-29 12:40:46'),
(865, 14, 'lead_update_reviewed', 'Update reviewed', 'Employee update reviewed by manager.', 141, '/employee-leads/141?assignmentId=272', 0, NULL, '2026-11-29 12:42:59'),
(866, 14, 'lead_assignment_ended', 'Lead assignment ended', 'The manager changed this lead to Final.', 141, '/employee-leads/141/history/272', 0, NULL, '2026-11-29 12:45:12'),
(867, 14, 'lead_assigned', 'Lead assigned', 'A Sales lead is ready for follow-up.', 136, '/employee-leads/136?assignmentId=273', 0, NULL, '2026-11-29 12:47:05'),
(868, 14, 'lead_assigned', 'Lead assigned', 'A Sales lead is ready for follow-up.', 138, '/employee-leads/138?assignmentId=274', 0, NULL, '2026-11-29 12:49:32'),
(869, 14, 'lead_assigned', 'Lead assigned', 'A Sales lead is ready for follow-up.', 140, '/employee-leads/140?assignmentId=275', 0, NULL, '2026-11-29 12:51:15'),
(870, 1, 'lead_manager_review', 'Lead update needs review', 'An assigned employee submitted a lead update.', 138, '/leads/138?reviewAssignmentId=274', 0, NULL, '2026-11-29 13:04:39'),
(871, 14, 'lead_update_reviewed', 'Update reviewed', 'Employee update reviewed by manager.', 138, '/employee-leads/138?assignmentId=274', 0, NULL, '2026-11-29 13:08:20'),
(872, 14, 'lead_assignment_ended', 'Lead assignment ended', 'The manager changed this lead to Final.', 138, '/employee-leads/138/history/274', 0, NULL, '2026-11-29 13:09:38'),
(873, 10, 'lead_execution_assigned', 'Execution work assigned', 'Execution work is assigned to you.', 138, '/employee-leads/138?assignmentId=276', 0, NULL, '2026-11-29 13:23:44'),
(874, 11, 'lead_execution_assigned', 'Execution work assigned', 'Execution work is assigned to you.', 138, '/employee-leads/138?assignmentId=277', 0, NULL, '2026-11-29 13:23:44'),
(875, 1, 'lead_manager_review', 'Execution work needs review', 'An assigned employee submitted execution work for review.', 138, '/leads/138?reviewAssignmentId=277', 0, NULL, '2026-11-29 13:33:43'),
(876, 11, 'lead_work_approved', 'Work approved', 'Execution work approved by manager.', 138, '/employee-leads/138/history/277', 0, NULL, '2026-11-29 13:37:46'),
(877, 10, 'lead_assignment_ended', 'Lead assignment ended', 'The manager changed this lead to On Hold.', 138, '/employee-leads/138/history/276', 0, NULL, '2026-11-29 13:38:16'),
(878, 11, 'lead_assignment_ended', 'Lead assignment ended', 'The manager changed this lead to On Hold.', 138, '/employee-leads/138/history/277', 0, NULL, '2026-11-29 13:38:16'),
(879, 10, 'lead_execution_assigned', 'Execution work assigned', 'Execution work is assigned to you.', 138, '/employee-leads/138?assignmentId=278', 0, NULL, '2026-11-29 13:42:04'),
(880, 1, 'lead_manager_review', 'Execution work needs review', 'An assigned employee submitted execution work for review.', 138, '/leads/138?reviewAssignmentId=278', 0, NULL, '2026-11-29 13:43:47'),
(881, 10, 'lead_work_approved', 'Work approved', 'Execution work approved by manager.', 138, '/employee-leads/138/history/278', 0, NULL, '2026-11-29 13:44:30'),
(882, 10, 'lead_assignment_ended', 'Work assignment ended', 'ended', 138, '/employee-leads/138/history/278', 0, NULL, '2026-11-29 13:45:06'),
(883, 10, 'lead_execution_assigned', 'Execution work assigned', 'Execution work is assigned to you.', 141, '/employee-leads/141?assignmentId=279', 0, NULL, '2026-11-29 13:46:46'),
(884, 1, 'lead_manager_review', 'Execution work needs review', 'An assigned employee submitted execution work for review.', 141, '/leads/141?reviewAssignmentId=279', 0, NULL, '2026-11-29 13:47:16'),
(885, 10, 'lead_work_returned', 'Work needs another update', 'do this agian', 141, '/employee-leads/141?assignmentId=279', 1, '2026-11-29 13:48:30', '2026-11-29 13:48:08'),
(886, 1, 'lead_manager_review', 'Execution work needs review', 'An assigned employee submitted execution work for review.', 141, '/leads/141?reviewAssignmentId=279', 0, NULL, '2026-11-29 13:49:39'),
(887, 10, 'lead_work_approved', 'Work approved', 'Execution work approved by manager.', 141, '/employee-leads/141/history/279', 0, NULL, '2026-11-29 13:50:27'),
(888, 10, 'lead_completed', 'Lead completed', 'The manager completed this lead.', 141, '/employee-leads/141/history/279', 0, NULL, '2026-11-29 13:53:39');

-- Table: sessions
DROP TABLE IF EXISTS `sessions`;
CREATE TABLE `sessions` (
  `id` int NOT NULL AUTO_INCREMENT,
  `user_id` int NOT NULL,
  `session_token` varchar(255) NOT NULL,
  `expires_at` datetime NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `session_token` (`session_token`),
  KEY `fk_session_user` (`user_id`),
  CONSTRAINT `fk_session_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=570 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT INTO `sessions` (`id`, `user_id`, `session_token`, `expires_at`) VALUES
(1, 1, '510d1a5f760645f51867d0f34265eb891bd1a8d5fc3fcb9ba4ad037af868656e', '2026-08-27 03:37:43'),
(4, 1, '83d5827081027722c54e560ec1c90e5b69eeb636a007562d0a250156f47e4fb4', '2026-08-27 05:22:06'),
(11, 1, '1c98a6851db3e444c78744633d98c2d0d897085a42b96426dfbd482732eee22a', '2026-08-28 04:17:34'),
(17, 1, 'a0863a1feae9902bf62c1e8bb00103ab5f87fab679cd9db7463b66abfa30e82d', '2026-08-28 05:22:38'),
(18, 1, '95659a43d35b12f247a038c4ae427506b0e31eb3db0f8ac214e579ce54be0853', '2026-08-28 05:32:34'),
(22, 1, 'c95ddeb71dcec5723964f9d9574a639f1f10dbdf987b1d24750e3ee6d205ea2a', '2026-08-30 00:32:49'),
(24, 1, '7811439c5f984a58dff9ce2479071218d50d1759461696077d665b7da7e07a70', '2026-08-30 06:09:03'),
(25, 1, '4bcb25223fafbc478e3c6ac93388f15886b002ac1c04ded655b790522fd2654b', '2026-08-30 06:25:19'),
(27, 1, '99e13bddf3b8d239a0dcb3fe2a50400abaab6c1d56016377fc624f25f5e5f635', '2026-08-31 04:07:00'),
(28, 1, 'cbbe6aed0a4a2359e868e27174f0787520b06fb2e86c2c8865201fcc091c9576', '2026-08-31 05:42:02'),
(29, 1, 'dde760a8f3be5c9c176a9d6337ef2b8b75a74c66bf0631259da38f1f3ba8884a', '2026-08-31 05:56:26'),
(31, 1, '16584f57a8c5a57832406b2319cfc34296769840f07b378aa85b1e83df068aa2', '2026-08-31 23:16:41'),
(33, 1, '9b144489606908b3e4a66a67b1ecdeaf329c200003961c9508d4c109381b46e0', '2026-08-31 23:46:35'),
(35, 1, '6dbecc012d849272726b9fd71a397088e8318418de9ee20d9c6ace874ba8db90', '2026-09-02 12:41:49'),
(37, 1, 'deeeb47d7f664213b902c6c3b71d6fa107d155b3cdc214f2681d266290ecc1d2', '2026-09-02 13:14:00'),
(40, 1, '5623533d2589284a4a6d74e49c97cc3fe41e7c98f36214a4c9d6219e81160979', '2026-09-03 17:52:31'),
(43, 1, '5a9470123cb19338fd4a22c60ed69e3c489460c9048bef52fa086113a7ce8df1', '2026-09-06 11:51:45'),
(46, 1, '19a40a6d3a10c0f48d52ba7176b6f651ff4338629fe0bcadc5629999aec06211', '2026-09-06 14:38:20'),
(48, 1, '3c5301a92b354f9a16cdef56c1c13b2313fdb779da65e0d91ab9ac6f12c9b0a2', '2026-09-06 15:38:21'),
(50, 1, '77b046c4fe8766d87cb1a8253defb1e36f077b564146864d27fba6ab849b7d3c', '2026-09-06 16:20:40'),
(52, 1, 'fb822aca11bc3b4b53e2de92ae15d395343bc64677a57c96122039d268373b8e', '2026-09-06 17:08:02'),
(57, 1, '7f443ca478a90ec7b5ccaf548801f62e6c3b3e0e5be5e3d9df0ce92016fb4698', '2026-09-06 18:23:09'),
(63, 1, '5dac32607510bfb9098ab6e501f63e96e316095689611ccdfeb2a10627b2c752', '2026-09-11 18:26:18'),
(82, 1, '58bf1864ab142c4897219882bbd8ad5428254a8886350b2384d61b3efa8b33e6', '2026-09-14 13:01:20'),
(89, 1, 'e0f49577ef91ad4e3f950e36fed3c64f1c72790f01aca91ce0035e8ab4adb6ec', '2026-09-14 12:35:31'),
(94, 1, '61fac7725409ed4554af0ae3bd346faa486ecef107f5f0592fe0676d5c4fd840', '2026-09-15 07:42:44'),
(98, 1, '8d47c28ee30fd43d8c786d068aa0da1a75689041ea6f586f5de4e69a0d0fc029', '2026-09-15 13:42:30'),
(101, 1, 'a31b0cdddce6884caf53d60034ed8625f77508787e834d73cf701954be864e21', '2026-09-29 12:24:54'),
(105, 1, 'c76da9e2eafcf5fd8e9fc5c31f041488d775a5cabfcd50d5a7d2184eed517e7d', '2026-09-29 16:50:38'),
(135, 1, 'b35892353a839253df02cc8598bbd4419bd92b2cb2b6f1cba0c7b1fd29e79ae8', '2026-09-30 15:18:30'),
(154, 1, 'dbb1b5edb956ddd009871bd25ca13688a31de75a42c58a59c74f73e3bd91e5fc', '2026-10-01 16:31:43'),
(208, 1, 'cedd5c605ad2e8ed187cc1c8bc293fde77803909ee6c72d307e5d29b5a174154', '2026-11-17 19:19:30'),
(210, 1, '7caab49283c25dd09fff69c23fdcb5c238dd47549362111a5ab8aae254ecd39e', '2026-11-17 19:21:11'),
(448, 14, '17c3b3bf21d55ce4e7948841651224dfb93653d055e340371bad3789377c8e7d', '2026-12-06 07:46:38'),
(534, 10, 'cf3795a92ac25e436c3fa66103049f7a243d51e3ed3dcc530114f575489c157a', '2026-12-06 13:59:49'),
(553, 1, 'a1ff73a4f7aae6efcf3870153d94352a66a7ffd9781646e2a55cf0bd15c59520', '2026-12-06 14:46:47'),
(561, 10, 'e2a509564b81b04fac9a3f7b711a87289320d5d86bc6e1830aae87653822d7ef', '2026-12-06 10:58:46'),
(563, 1, 'aacc1160b98c3083cb9a9b0c2fe7c32c0af0b200c5e9ae1fd48afe98662c307a', '2026-12-06 11:00:31'),
(564, 11, '7728ad3377fd6e1ed8faacbb216995c41d6e2340d9e14801aec2d6e0215ddcf2', '2026-12-06 11:01:00'),
(566, 11, '79a1bd9d4f5aa400fdb7db7be3becef66074caf300aa4b15134b18cbc7b84e4c', '2026-12-06 12:46:13'),
(567, 11, 'f571ceb938523bc4d194a5033125414b385ae29e10b7155d7a2ae543de6361d1', '2026-12-06 13:24:03'),
(568, 11, '1451a5857d3f875d49c64cdd4fa9626fdf00286d096e8667bee7b897bea98cab', '2026-12-06 13:31:55'),
(569, 11, '73b4703c3205ff1b4ee4e68cf9ab04b299840b7d837f7f7acb86d19e684429dc', '2026-12-06 13:33:07');

-- Table: task_events
DROP TABLE IF EXISTS `task_events`;
CREATE TABLE `task_events` (
  `id` int NOT NULL AUTO_INCREMENT,
  `task_id` int NOT NULL,
  `event_type` varchar(40) NOT NULL,
  `actor_user_id` int NOT NULL,
  `recipient_user_id` int DEFAULT NULL,
  `previous_assignee_user_id` int DEFAULT NULL,
  `source_handoff_id` int DEFAULT NULL,
  `message` text,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_task_events_handoff_event` (`source_handoff_id`,`event_type`),
  KEY `idx_task_events_timeline` (`task_id`,`created_at`,`id`),
  CONSTRAINT `fk_task_events_source_handoff` FOREIGN KEY (`source_handoff_id`) REFERENCES `task_handoffs` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_task_events_task` FOREIGN KEY (`task_id`) REFERENCES `tasks` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=51 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Table: task_handoffs
DROP TABLE IF EXISTS `task_handoffs`;
CREATE TABLE `task_handoffs` (
  `id` int NOT NULL AUTO_INCREMENT,
  `task_id` int NOT NULL,
  `from_user_id` int NOT NULL,
  `to_user_id` int NOT NULL,
  `note` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `status` enum('pending','accepted','rejected') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'pending',
  `rejection_reason` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `responded_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `fk_handoff_from_user` (`from_user_id`),
  KEY `idx_handoff_task` (`task_id`),
  KEY `idx_handoff_to_user_status` (`to_user_id`,`status`),
  CONSTRAINT `fk_handoff_from_user` FOREIGN KEY (`from_user_id`) REFERENCES `users` (`id`),
  CONSTRAINT `fk_handoff_task` FOREIGN KEY (`task_id`) REFERENCES `tasks` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_handoff_to_user` FOREIGN KEY (`to_user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB AUTO_INCREMENT=11 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Table: tasks
DROP TABLE IF EXISTS `tasks`;
CREATE TABLE `tasks` (
  `id` int NOT NULL AUTO_INCREMENT,
  `title` varchar(255) NOT NULL,
  `priority` enum('high','medium','low') NOT NULL DEFAULT 'medium',
  `created_by` int NOT NULL,
  `assigned_to` int NOT NULL,
  `pending_assignee_id` int DEFAULT NULL,
  `due_date` date DEFAULT NULL,
  `assigned_date` date NOT NULL DEFAULT (curdate()),
  `status` enum('assigned','in_progress','submitted','under_review','changes_required','completed') DEFAULT 'assigned',
  `progress` int DEFAULT '0',
  `review_note` text,
  `completed_at` datetime DEFAULT NULL,
  `assignment_status` enum('pending','accepted','rejected') NOT NULL DEFAULT 'pending',
  `rejection_reason` text,
  `responded_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `created_by` (`created_by`),
  KEY `assigned_to` (`assigned_to`),
  KEY `fk_task_pending_assignee` (`pending_assignee_id`),
  CONSTRAINT `fk_task_pending_assignee` FOREIGN KEY (`pending_assignee_id`) REFERENCES `users` (`id`),
  CONSTRAINT `tasks_ibfk_1` FOREIGN KEY (`created_by`) REFERENCES `users` (`id`),
  CONSTRAINT `tasks_ibfk_2` FOREIGN KEY (`assigned_to`) REFERENCES `users` (`id`)
) ENGINE=InnoDB AUTO_INCREMENT=74 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Table: user_permissions
DROP TABLE IF EXISTS `user_permissions`;
CREATE TABLE `user_permissions` (
  `id` int NOT NULL AUTO_INCREMENT,
  `user_id` int NOT NULL,
  `permission` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `granted_by` int DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `unique_user_permission` (`user_id`,`permission`),
  KEY `fk_user_permissions_granted_by` (`granted_by`),
  CONSTRAINT `fk_user_permissions_granted_by` FOREIGN KEY (`granted_by`) REFERENCES `users` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_user_permissions_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Table: users
DROP TABLE IF EXISTS `users`;
CREATE TABLE `users` (
  `id` int NOT NULL AUTO_INCREMENT,
  `full_name` varchar(100) NOT NULL,
  `avatar_preset_id` varchar(32) DEFAULT NULL,
  `email` varchar(255) NOT NULL,
  `phone` varchar(20) DEFAULT NULL,
  `password` varchar(255) NOT NULL,
  `role` varchar(50) NOT NULL,
  `status` varchar(50) NOT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT '1',
  `can_manage_attendance` tinyint(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  UNIQUE KEY `email` (`email`)
) ENGINE=InnoDB AUTO_INCREMENT=15 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT INTO `users` (`id`, `full_name`, `avatar_preset_id`, `email`, `phone`, `password`, `role`, `status`, `is_active`, `can_manage_attendance`) VALUES
(1, 'Mayank', 'face-01', 'mayank@solezz.in', NULL, '$2b$10$zFSJLJdJEG5h0WWG4Yf.cu.5TuGcOdHSUgIdWr4/Bu7CJ8jU4Hmna', 'manager', 'approved', 1, 0),
(9, 'Sumit Tiwari', NULL, 'sumit@solezz.in', '9675146585', '$2b$10$Jwf/ixkcLT2dGXVFkBJ9xOZVPsCcSK6luYUtJ3FbzJ9ahpRJ8aMuG', 'employee', 'approved', 1, 0),
(10, 'Manisha Singh', NULL, 'manisha@solezz.in', '9548525700', '$2b$10$3LYoAzq75Jnv6PZJBiLzD.3MkFDGGdkR5dBjJdBku2a0SI8bw6.Am', 'employee', 'approved', 1, 1),
(11, 'Ashna', NULL, 'ashna@solezz.in', '4687867874', '$2b$10$xxL4wwTmlDUI1ZibJLNuZeKJh3Ez6gPRSxqXau119Qk7kVQTQSVGW', 'employee', 'approved', 1, 0),
(12, 'Anjali Kushwah', NULL, 'anjalikushwah3333@gmail.com', NULL, '$2b$10$jr/SoPv/go035lCRZX68YusBqxgb3Y80qRhf2kV2s/WmJQVqE7qPi', 'admin', 'approved', 1, 0),
(13, 'Tanvi', NULL, 'tanvi@solezz.in', NULL, '$2b$10$MKauodcWa8sAT0BLQeazBeq6B63N9LeZ3bmYd8Iy2APJuTCNB3uya', 'manager', 'approved', 1, 0),
(14, 'Sunny', NULL, 'sunny@solezz.in', '4156485486', '$2b$10$d3FgSnld81sgVyrn0rrVwu/ghNDNdQxKrmmtVniR7cSVrKgegunHC', 'employee', 'approved', 1, 0);

SET FOREIGN_KEY_CHECKS = 1;
-- EXPORT COMPLETE
