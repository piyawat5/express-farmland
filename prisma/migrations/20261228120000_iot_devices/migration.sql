-- CreateTable
CREATE TABLE `Device` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `ownerId` INTEGER NOT NULL,
    `systemId` INTEGER NOT NULL,
    `name` VARCHAR(40) NOT NULL,
    `keyHash` VARCHAR(64) NOT NULL,
    `keyHint` VARCHAR(8) NOT NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `firmwareVersion` VARCHAR(20) NULL,
    `lastSeenAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `Device_keyHash_key`(`keyHash`),
    INDEX `Device_ownerId_idx`(`ownerId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `SensorReading` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `deviceId` INTEGER NOT NULL,
    `systemId` INTEGER NOT NULL,
    `paramKey` VARCHAR(8) NOT NULL,
    `value` DECIMAL(10, 3) NOT NULL,
    `calibrated` BOOLEAN NOT NULL DEFAULT false,
    `at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `SensorReading_deviceId_paramKey_at_idx`(`deviceId`, `paramKey`, `at`),
    INDEX `SensorReading_systemId_paramKey_at_idx`(`systemId`, `paramKey`, `at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `SensorAlert` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `deviceId` INTEGER NOT NULL,
    `ownerId` INTEGER NOT NULL,
    `systemId` INTEGER NOT NULL,
    `paramKey` VARCHAR(8) NULL,
    `status` VARCHAR(8) NOT NULL,
    `danger` BOOLEAN NOT NULL DEFAULT false,
    `value` DECIMAL(10, 3) NULL,
    `calibrated` BOOLEAN NOT NULL DEFAULT false,
    `openKey` VARCHAR(40) NULL,
    `openedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lastNotifiedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `ackAt` DATETIME(3) NULL,
    `closedAt` DATETIME(3) NULL,

    UNIQUE INDEX `SensorAlert_openKey_key`(`openKey`),
    INDEX `SensorAlert_ownerId_closedAt_idx`(`ownerId`, `closedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `Device` ADD CONSTRAINT `Device_ownerId_fkey` FOREIGN KEY (`ownerId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Device` ADD CONSTRAINT `Device_systemId_fkey` FOREIGN KEY (`systemId`) REFERENCES `CrabSystem`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SensorReading` ADD CONSTRAINT `SensorReading_deviceId_fkey` FOREIGN KEY (`deviceId`) REFERENCES `Device`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SensorAlert` ADD CONSTRAINT `SensorAlert_deviceId_fkey` FOREIGN KEY (`deviceId`) REFERENCES `Device`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

